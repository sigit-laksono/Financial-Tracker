import { asc, desc, eq } from "drizzle-orm";
import type { AssetDto, NetWorthSummaryDto } from "../../../shared/src/dtos";
import type { AppDb } from "../db";
import { appSettings, assets, categories } from "../db/schema";
import { computeLedgerSnapshot } from "./ledgerSnapshot";

export function mapAssetRow(row: typeof assets.$inferSelect): AssetDto {
  const valuation = row.valuationAmount;
  const cost = row.acquisitionCost ?? null;
  let gainLoss: number | null = null;
  let gainLossPercent: number | null = null;

  if (cost != null && cost > 0) {
    gainLoss = valuation - cost;
    gainLossPercent = Number(((gainLoss / cost) * 100).toFixed(1));
  }

  return {
    id: row.id,
    name: row.name,
    category: row.category,
    type: row.type as AssetDto["type"],
    valuationAmount: valuation,
    acquisitionCost: cost,
    unrealizedGainLoss: gainLoss,
    unrealizedGainLossPercent: gainLossPercent,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Active wallets with live balance (and remaining limit for credit cards). */
export async function listActiveWalletsWithBalance(db: AppDb) {
  const snap = await computeLedgerSnapshot(db);
  return snap.wallets.filter((w) => w.isActive);
}

/** Non-archived categories in display order. */
export async function listActiveCategories(db: AppDb) {
  const rows = await db
    .select()
    .from(categories)
    .where(eq(categories.isArchived, false))
    .orderBy(asc(categories.sortOrder), asc(categories.id));
  return rows;
}

/** Cycle settings an agent needs to reason about periods. Whitelisted: never exposes the PIN hash. */
export async function getCycleSettings(db: AppDb) {
  const [row] = await db
    .select({
      gajianStartDay: appSettings.gajianStartDay,
      cardCutoffDay: appSettings.cardCutoffDay,
      statementDay: appSettings.statementDay,
      cardPaymentDay: appSettings.cardPaymentDay,
      defaultSalaryWalletId: appSettings.defaultSalaryWalletId,
    })
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  return row ?? null;
}

/** Net worth: liquid cash + investments + fixed assets minus debts and unpaid card bills. */
export async function getNetWorthSummary(db: AppDb): Promise<NetWorthSummaryDto> {
  const [snapshot, assetRows] = await Promise.all([
    computeLedgerSnapshot(db),
    db.select().from(assets).orderBy(desc(assets.valuationAmount)),
  ]);

  const mappedAssets = assetRows.map(mapAssetRow);

  // 1. Liquid Assets
  const liquidWallets = snapshot.wallets
    .filter((w) => w.isActive && w.type !== "credit_card")
    .map((w) => ({
      id: w.id,
      name: w.name,
      balance: w.balance,
      provider: w.provider,
      color: w.color,
    }));
  const totalLiquidAssets = snapshot.totalLiquidCash;

  // 2. Investment & Fixed Assets
  const investments = mappedAssets.filter((a) => a.category === "investment");
  const fixedAssets = mappedAssets.filter((a) => a.category === "fixed");

  const totalInvestmentAssets = investments.reduce((sum, a) => sum + a.valuationAmount, 0);
  const totalFixedAssets = fixedAssets.reduce((sum, a) => sum + a.valuationAmount, 0);
  const totalAssets = totalLiquidAssets + totalInvestmentAssets + totalFixedAssets;

  // 3. Liabilities (Debts & Unpaid CC)
  const payableAccounts = snapshot.accounts.filter(
    (a) => a.direction === "payable" && !a.closed && a.remainingBalance > 0,
  );
  const totalDebtPrincipal = payableAccounts.reduce((sum, a) => sum + a.remainingBalance, 0);
  const totalCcLiabilities = snapshot.unpaidCcDailyTotalAllCycles;
  const totalLiabilities = totalDebtPrincipal + totalCcLiabilities;

  const liabilitiesBreakdown = [
    ...payableAccounts.map((a) => ({
      id: a.id,
      name: a.name,
      balance: a.remainingBalance,
      lender: a.lender,
      kind: a.kind,
    })),
    ...(totalCcLiabilities > 0
      ? [
          {
            id: -1,
            name: "Tagihan Kartu Kredit Berjalan",
            balance: totalCcLiabilities,
            lender: "Bank Penerbit CC",
            kind: "card_cycle",
          },
        ]
      : []),
  ];

  // 4. Net Worth & Debt-to-Asset Ratio
  const totalNetWorth = totalAssets - totalLiabilities;
  const debtToAssetRatio =
    totalAssets > 0
      ? Number(((totalLiabilities / totalAssets) * 100).toFixed(1))
      : totalLiabilities > 0
        ? null
        : 0;

  // 5. Monthly Living Expense Baseline for Financial Stage
  const monthlyBurnEstimate =
    snapshot.settings.netSalary > 0 ? snapshot.settings.netSalary * 0.5 : 3_000_000;
  const liquidPlusInvest = totalLiquidAssets + totalInvestmentAssets;

  let financialStage: NetWorthSummaryDto["financialStage"];
  if (totalNetWorth < 0) {
    financialStage = {
      level: "debt_hazard",
      title: "Defisit Bersih / Perlu Restrukturisasi",
      description:
        "Total liabilitas dan utang melebihi akumulasi aset. Prioritaskan pelunasan utang dan stop penambahan liabilitas baru.",
      badgeTone: "danger",
    };
  } else if (liquidPlusInvest < 3 * monthlyBurnEstimate) {
    financialStage = {
      level: "starting",
      title: "Tahap Memulai (Starting Out)",
      description:
        "Kekayaan bersih positif. Fokus berikutnya adalah mengakumulasi dana darurat likuid hingga mencukupi 3-6 bulan kebutuhan.",
      badgeTone: "highlight",
    };
  } else if (liquidPlusInvest < 12 * monthlyBurnEstimate) {
    financialStage = {
      level: "secure",
      title: "Keamanan Finansial (Financial Security)",
      description:
        "Cadangan dana likuid dan portofolio investasi telah mencukupi kebutuhan biaya hidup 6-12 bulan. Fondasi finansial Anda kokoh.",
      badgeTone: "soft",
    };
  } else if (liquidPlusInvest < 60 * monthlyBurnEstimate) {
    financialStage = {
      level: "stable",
      title: "Stabilitas Finansial (Financial Stability)",
      description:
        "Kekayaan bersih dan aset produktif telah mencukupi kebutuhan biaya hidup beberapa tahun ke depan.",
      badgeTone: "primary",
    };
  } else {
    financialStage = {
      level: "independent",
      title: "Kemandirian Finansial (Financial Independence)",
      description:
        "Aset investasi dan kekayaan bersih telah mencapai tingkat kebebasan finansial jangka panjang.",
      badgeTone: "primary",
    };
  }

  const summary: NetWorthSummaryDto = {
    totalNetWorth,
    totalLiquidAssets,
    totalInvestmentAssets,
    totalFixedAssets,
    totalAssets,
    totalLiabilities,
    debtToAssetRatio,
    financialStage,
    breakdown: {
      liquidWallets,
      investments,
      fixedAssets,
      liabilities: liabilitiesBreakdown,
    },
  };


  return summary;
}