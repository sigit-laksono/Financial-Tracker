import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import type {
  BudgetCategorySummary,
  BudgetItemDto,
  BudgetOverviewDto,
  BudgetStatus,
} from "../../../shared/src/dtos";
import type { AppDb } from "../db";
import { budgets, categories, transactionSplits, transactions } from "../db/schema";
import { isValidYearMonth, jakartaToday, periodBounds, periodForDate, shiftMonth } from "./dates";
import { ValidationError } from "./errors";
import { computeLedgerSnapshot } from "./ledgerSnapshot";
import { getSettings } from "./settingsService";
import {
  computeSettlementExpenseAmount,
  getCcCycleAllocatedByTxId,
  resolveDebtExpenseCategoryName,
} from "./settlementExpense";

export function resolveBudgetsForPeriod(
  budgetRows: Array<typeof budgets.$inferSelect>,
  period: string,
  spentByCategory: Map<string, number>,
  periodEnd: string,
  today: string,
  periodStart?: string,
): BudgetItemDto[] {
  const defaultMap = new Map<string, typeof budgets.$inferSelect>();
  const overrideMap = new Map<string, typeof budgets.$inferSelect>();
  for (const row of budgetRows) {
    if (row.period === "default") defaultMap.set(row.category, row);
    else if (row.period === period) overrideMap.set(row.category, row);
  }

  const allCats = new Set([...defaultMap.keys(), ...overrideMap.keys()]);
  const endMs = new Date(`${periodEnd}T00:00:00Z`).getTime();
  const todayMs = new Date(`${today}T00:00:00Z`).getTime();

  let daysRemaining: number;
  if (today > periodEnd) {
    daysRemaining = 0;
  } else if (periodStart && today < periodStart) {
    const startMs = new Date(`${periodStart}T00:00:00Z`).getTime();
    daysRemaining = Math.max(1, Math.floor((endMs - startMs) / 86_400_000) + 1);
  } else {
    daysRemaining = Math.max(1, Math.floor((endMs - todayMs) / 86_400_000) + 1);
  }

  return [...allCats]
    .map((category): BudgetItemDto | null => {
      const override = overrideMap.get(category) ?? null;
      const base = defaultMap.get(category) ?? null;
      const effective = override ?? base;
      if (!effective) return null;

      const spentAmount = spentByCategory.get(category) ?? 0;
      const remainingAmount = effective.limitAmount - spentAmount;
      const percentUsed =
        effective.limitAmount > 0 ? Math.round((spentAmount / effective.limitAmount) * 100) : 0;
      // Compare exact amounts, not the rounded percentage: 995rb of 1jt rounds to 100% but is
      // not over budget yet.
      const status: BudgetStatus =
        effective.limitAmount > 0 && spentAmount > effective.limitAmount
          ? "over"
          : effective.limitAmount > 0 && spentAmount >= effective.limitAmount * 0.8
            ? "warning"
            : "ok";

      return {
        id: effective.id,
        category,
        period: effective.period,
        effectivePeriod: effective.period,
        isOverride: Boolean(override),
        templateId: base?.id ?? null,
        templateLimit: base?.limitAmount ?? null,
        limitAmount: effective.limitAmount,
        spentAmount,
        remainingAmount,
        percentUsed,
        dailyAllowanceRemaining:
          daysRemaining > 0 && remainingAmount > 0 ? Math.floor(remainingAmount / daysRemaining) : 0,
        status,
      };
    })
    .filter((item): item is BudgetItemDto => item !== null)
    .sort((a, b) => b.percentUsed - a.percentUsed);
}

/** Spending per category inside [start, end], with splits and the debt part of settlements. */
export async function computeSpentByCategoryInBounds(
  db: AppDb,
  start: string,
  end: string,
  categoryRows: Array<{ name: string; type: string }>,
): Promise<Map<string, number>> {
  const txRows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      category: transactions.category,
      amount: transactions.amount,
      ccCycleKey: transactions.ccCycleKey,
      installmentId: transactions.installmentId,
    })
    .from(transactions)
    .where(
      and(
        or(
          and(eq(transactions.type, "expense"), eq(transactions.isConvertedToInstallment, false)),
          eq(transactions.type, "settlement"),
        ),
        gte(transactions.transactionDate, start),
        lte(transactions.transactionDate, end),
      ),
    );

  const expenseIds = txRows.filter((r) => r.type === "expense").map((r) => r.id);
  const settlementIds = txRows.filter((r) => r.type === "settlement").map((r) => r.id);

  const [splitRows, ccCycleAllocatedByTxId] = await Promise.all([
    expenseIds.length > 0
      ? db
          .select()
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, expenseIds))
      : [],
    getCcCycleAllocatedByTxId(db, settlementIds),
  ]);

  const splitsByTxId = new Map<number, typeof splitRows>();
  for (const s of splitRows) {
    const arr = splitsByTxId.get(s.transactionId) ?? [];
    arr.push(s);
    splitsByTxId.set(s.transactionId, arr);
  }

  const spentByCategory = new Map<string, number>();
  for (const r of txRows) {
    if (r.type === "settlement") {
      const instAmt = computeSettlementExpenseAmount(r, ccCycleAllocatedByTxId);
      if (instAmt > 0) {
        const resolvedCat = resolveDebtExpenseCategoryName(r.category, categoryRows);
        spentByCategory.set(resolvedCat, (spentByCategory.get(resolvedCat) ?? 0) + instAmt);
      }
      continue;
    }

    const splits = splitsByTxId.get(r.id);
    if (splits && splits.length > 0) {
      for (const s of splits) {
        spentByCategory.set(s.category, (spentByCategory.get(s.category) ?? 0) + s.amount);
      }
    } else {
      spentByCategory.set(r.category, (spentByCategory.get(r.category) ?? 0) + r.amount);
    }
  }
  return spentByCategory;
}


/** Budget overview (per category + 50/30/20 buckets) for a gajian period; defaults to the current one. */
export async function getBudgetSummary(
  db: AppDb,
  queryPeriod?: string,
): Promise<BudgetOverviewDto> {
  if (queryPeriod !== undefined && !isValidYearMonth(queryPeriod)) {
    throw new ValidationError("Parameter period harus YYYY-MM yang valid.");
  }

  const today = jakartaToday();
  const settings = await getSettings(db);
  const currentPeriod = periodForDate(
    today,
    "gajian",
    settings.gajianStartDay,
    settings.cardCutoffDay,
  );
  const requestedPeriod = queryPeriod ?? currentPeriod;
  const bounds = periodBounds(
    requestedPeriod,
    "gajian",
    settings.gajianStartDay,
    settings.cardCutoffDay,
  );

  const [budgetRows, categoryRows, distinctDates, snap] = await Promise.all([
    db.select().from(budgets),
    db.select().from(categories),
    db.selectDistinct({ transactionDate: transactions.transactionDate }).from(transactions),
    computeLedgerSnapshot(db, today),
  ]);

  const spentByCategory = await computeSpentByCategoryInBounds(
    db,
    bounds.start,
    bounds.end,
    categoryRows,
  );

  const availablePeriodSet = new Set<string>([
    currentPeriod,
    shiftMonth(currentPeriod, -1),
    shiftMonth(currentPeriod, 1),
    requestedPeriod,
    ...distinctDates.map((d) =>
      periodForDate(d.transactionDate, "gajian", settings.gajianStartDay, settings.cardCutoffDay),
    ),
    ...budgetRows.map((b) => b.period).filter((p) => p !== "default"),
  ]);
  const availablePeriods = [...availablePeriodSet].sort((a, b) => b.localeCompare(a));

  const totalLiquidCash = snap.totalLiquidCash;
  const isCurrentPeriod = requestedPeriod === currentPeriod;

  const defaultMap = new Map<string, typeof budgets.$inferSelect>();
  const overrideMap = new Map<string, typeof budgets.$inferSelect>();
  for (const b of budgetRows) {
    if (b.period === "default") defaultMap.set(b.category.toLowerCase(), b);
    else if (b.period === requestedPeriod) overrideMap.set(b.category.toLowerCase(), b);
  }

  const spentMap = new Map<string, number>();
  for (const [catName, amt] of spentByCategory.entries()) {
    const k = catName.toLowerCase();
    spentMap.set(k, (spentMap.get(k) ?? 0) + amt);
  }

  const expenseCategories = categoryRows.filter((c) => {
    if (c.type !== "expense") return false;
    if (!c.isArchived) return true;
    const k = c.name.toLowerCase();
    const budgetRow = overrideMap.get(k) ?? defaultMap.get(k);
    return (budgetRow?.limitAmount ?? 0) > 0 || (spentMap.get(k) ?? 0) > 0;
  });
  const categorySummaries: BudgetCategorySummary[] = expenseCategories.map((cat) => {
    const k = cat.name.toLowerCase();
    const budgetRow = overrideMap.get(k) ?? defaultMap.get(k);
    const budgetLimit = budgetRow?.limitAmount ?? 0;
    const actualSpent = spentMap.get(k) ?? 0;
    const remaining = budgetLimit - actualSpent;
    const percentUsed = budgetLimit > 0 ? Math.round((actualSpent / budgetLimit) * 100) : 0;
    const status: "safe" | "warning" | "exceeded" =
      budgetLimit > 0 && actualSpent > budgetLimit
        ? "exceeded"
        : budgetLimit > 0 && actualSpent >= budgetLimit * 0.8
          ? "warning"
          : "safe";

    return {
      categoryId: cat.id,
      categoryName: cat.name,
      bucket: cat.bucket,
      color: cat.color,
      budgetLimit,
      actualSpent,
      remaining,
      percentUsed,
      status,
    };
  });

  const needsCats = categorySummaries.filter((c) => c.bucket === "needs");
  const wantsCats = categorySummaries.filter((c) => c.bucket === "wants");
  const savingsCats = categorySummaries.filter((c) => c.bucket === "savings");

  // Bucket allocation is always the sum of its category budgets. Legacy manual
  // "bucket:*" rows are ignored (kept in the table, no longer read).
  const buildBucketSummary = (cats: BudgetCategorySummary[]) => {
    const categoryAllocatedTotal = cats.reduce((sum, c) => sum + c.budgetLimit, 0);
    const allocated = categoryAllocatedTotal;
    const allocationSource: "manual" | "categories" | "none" =
      categoryAllocatedTotal > 0 ? "categories" : "none";

    const spent = cats.reduce((sum, c) => sum + c.actualSpent, 0);
    const remaining = allocated > 0 ? Math.max(0, allocated - spent) : 0;

    return {
      allocated,
      categoryAllocatedTotal,
      allocationSource,
      remaining,
      spent,
      categories: cats,
    };
  };

  const needsBucket = buildBucketSummary(needsCats);
  const wantsBucket = buildBucketSummary(wantsCats);
  const savingsBucket = buildBucketSummary(savingsCats);

  const totalAllocated = needsBucket.allocated + wantsBucket.allocated + savingsBucket.allocated;
  const totalRemainingAllocated =
    needsBucket.remaining + wantsBucket.remaining + savingsBucket.remaining;

  const baselineFund = totalLiquidCash;
  const usedForShare = isCurrentPeriod ? totalRemainingAllocated : totalAllocated;
  const unallocated = baselineFund - usedForShare;

  const pctOfBaseline = (amount: number) =>
    baselineFund > 0 ? Math.round((amount / baselineFund) * 100) : 0;

  const summary: BudgetOverviewDto = {
    period: requestedPeriod,
    isCurrentPeriod,
    periodStart: bounds.start,
    periodEnd: bounds.end,
    availablePeriods,
    estimatedIncome: baselineFund,
    totalLiquidCash,
    totalRemainingAllocated,
    totalAllocated,
    unallocated,
    needs: {
      ...needsBucket,
      allocatedPercent: pctOfBaseline(
        isCurrentPeriod ? needsBucket.remaining : needsBucket.allocated,
      ),
    },
    wants: {
      ...wantsBucket,
      allocatedPercent: pctOfBaseline(
        isCurrentPeriod ? wantsBucket.remaining : wantsBucket.allocated,
      ),
    },
    savings: {
      ...savingsBucket,
      allocatedPercent: pctOfBaseline(
        isCurrentPeriod ? savingsBucket.remaining : savingsBucket.allocated,
      ),
    },
  };


  return summary;
}