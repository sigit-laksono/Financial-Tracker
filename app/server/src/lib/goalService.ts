import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { EmergencyFundRunwayDto, GoalDto } from "../../../shared/src/dtos";
import type { contributeGoalSchema } from "../../../shared/src/schemas";
import type { TransactionSource } from "../../../shared/src/types";
import type { AppDb } from "../db";
import { auditLogs, categories, goals, transactions, transactionSplits, wallets } from "../db/schema";
import { recordAuditLog } from "./auditService";
import { computeWalletBalance } from "./cashLedger";
import { addDaysToDate, jakartaToday } from "./dates";
import { NotFoundError, ValidationError } from "./errors";
import { lockLedger } from "./ledgerLock";
import { computeLedgerSnapshot } from "./ledgerSnapshot";

const EARMARK_ACTION = "goal_contribute_earmark";

/** Savings goals with progress plus the emergency-fund runway. */
export async function listGoals(
  db: AppDb,
): Promise<{ goals: GoalDto[]; emergencyFund: EmergencyFundRunwayDto }> {
  const today = jakartaToday();
  const ninetyDaysAgo = addDaysToDate(today, -90);

  const [goalRows, snap, recentExpenses] = await Promise.all([
    db.select().from(goals).orderBy(desc(goals.isEmergencyFund), desc(goals.id)),
    computeLedgerSnapshot(db, today),
    db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        category: transactions.category,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, "expense"),
          eq(transactions.isConvertedToInstallment, false),
          gte(transactions.transactionDate, ninetyDaysAgo),
        ),
      ),
  ]);

  const expIds = recentExpenses.map((e) => e.id);
  const splitRows =
    expIds.length > 0
      ? await db
          .select({
            transactionId: transactionSplits.transactionId,
            category: transactionSplits.category,
            amount: transactionSplits.amount,
          })
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, expIds))
      : [];

  const splitsByTxId = new Map<number, typeof splitRows>();
  for (const sp of splitRows) {
    const list = splitsByTxId.get(sp.transactionId) ?? [];
    list.push(sp);
    splitsByTxId.set(sp.transactionId, list);
  }

  const walletMap = new Map(snap.wallets.map((w) => [w.id, w.name]));
  const needsCatSet = new Set(
    snap.categories
      .filter((cat) => cat.type === "expense" && cat.bucket === "needs")
      .map((cat) => cat.name.trim().toLowerCase()),
  );

  let needsExpenseSum = 0;
  for (const exp of recentExpenses) {
    const txSplits = splitsByTxId.get(exp.id);
    if (txSplits && txSplits.length > 0) {
      for (const sp of txSplits) {
        if (needsCatSet.has(sp.category.trim().toLowerCase())) {
          needsExpenseSum += sp.amount;
        }
      }
    } else if (needsCatSet.has(exp.category.trim().toLowerCase())) {
      needsExpenseSum += exp.amount;
    }
  }

  let monthlyNeedsBurnRate = Math.round(needsExpenseSum / 3);
  if (monthlyNeedsBurnRate === 0) {
    monthlyNeedsBurnRate =
      snap.settings.netSalary > 0 ? Math.round(snap.settings.netSalary * 0.5) : 3_000_000;
  }

  const todayYearMonth = today.slice(0, 7);
  const items: GoalDto[] = goalRows.map((g) => {
    const remainingAmount = Math.max(0, g.targetAmount - g.currentAmount);
    const percentAchieved =
      g.targetAmount > 0
        ? Math.min(100, Math.round((g.currentAmount / g.targetAmount) * 100))
        : 0;

    let monthlyTargetSuggested: number | null = null;
    if (g.targetDate && remainingAmount > 0) {
      const targetYM = g.targetDate.slice(0, 7);
      const [tYear, tMonth] = targetYM.split("-").map(Number);
      const [cYear, cMonth] = todayYearMonth.split("-").map(Number);
      if (tYear && tMonth && cYear && cMonth) {
        const monthDiff = (tYear - cYear) * 12 + (tMonth - cMonth);
        const monthsLeft = Math.max(1, monthDiff);
        monthlyTargetSuggested = Math.ceil(remainingAmount / monthsLeft);
      }
    }

    return {
      id: g.id,
      name: g.name,
      emoji: g.emoji,
      targetAmount: g.targetAmount,
      currentAmount: g.currentAmount,
      targetDate: g.targetDate,
      isEmergencyFund: g.isEmergencyFund,
      walletId: g.walletId,
      walletName: g.walletId ? (walletMap.get(g.walletId) ?? null) : null,
      notes: g.notes,
      percentAchieved,
      remainingAmount,
      monthlyTargetSuggested,
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
    };
  });

  const emergencyGoals = goalRows.filter((g) => g.isEmergencyFund);
  let totalEmergencyFunds = emergencyGoals.reduce((sum, g) => sum + g.currentAmount, 0);

  // Fall back to live savings-wallet balance when no dedicated emergency goal has funds.
  if (totalEmergencyFunds === 0) {
    totalEmergencyFunds = Math.max(0, snap.totalSavingsCash);
  }

  const runwayMonths =
    monthlyNeedsBurnRate > 0
      ? Number((totalEmergencyFunds / monthlyNeedsBurnRate).toFixed(1))
      : 0;

  const runwayStatus: EmergencyFundRunwayDto["status"] =
    runwayMonths >= 6
      ? "excellent"
      : runwayMonths >= 3
        ? "good"
        : runwayMonths >= 1
          ? "warning"
          : "critical";

  const emergencyFund: EmergencyFundRunwayDto = {
    totalEmergencyFunds,
    monthlyNeedsBurnRate,
    runwayMonths,
    status: runwayStatus,
    recommendedMonthsMin: 3,
    recommendedMonthsMax: 6,
  };

  return { goals: items, emergencyFund };
}

export type ContributeGoalInput = z.output<typeof contributeGoalSchema> & {
  /**
   * Idempotency key. Must start with `goal:<id>:` so goalLedger can revert the progress when the
   * transfer is deleted. A repeated call returns the first contribution instead of adding again.
   */
  sourceRef?: string;
  source?: TransactionSource;
};

/**
 * Adds money to a goal. With a separate target wallet it records a transfer; otherwise it only
 * earmarks (moves progress, no transaction) and writes an audit log row.
 */
export async function contributeGoal(db: AppDb, goalId: number, input: ContributeGoalInput) {
  const [goal] = await db.select().from(goals).where(eq(goals.id, goalId)).limit(1);
  if (!goal) throw new NotFoundError("Target tabungan tidak ditemukan.");

  const sourceRef = input.sourceRef?.trim() || null;
  if (sourceRef && !sourceRef.startsWith(`goal:${goal.id}:`)) {
    throw new ValidationError("sourceRef setoran tabungan harus diawali goal:<id>:.");
  }

  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, input.walletId)).limit(1);
  if (!wallet) throw new NotFoundError("Dompet sumber tidak ditemukan.");
  if (wallet.type === "credit_card") {
    throw new ValidationError("Tidak dapat menyetor tabungan menggunakan kartu kredit.");
  }

  const [targetWallet] = goal.walletId
    ? await db.select().from(wallets).where(eq(wallets.id, goal.walletId)).limit(1)
    : [null];
  if (targetWallet && targetWallet.type === "credit_card") {
    throw new ValidationError("Dompet tujuan target tabungan tidak boleh berupa kartu kredit.");
  }

  const hasTargetWallet = Boolean(targetWallet && targetWallet.id !== wallet.id);
  const txDate = input.date ?? jakartaToday();
  const amount = input.amount;

  const [tabunganCategory] = hasTargetWallet
    ? await db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(and(eq(categories.type, "expense"), eq(categories.name, "Tabungan")))
        .limit(1)
    : [null];

  return await db.transaction(async (tx) => {
    await lockLedger(tx);

    if (sourceRef) {
      const [existingTx] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.sourceRef, sourceRef))
        .limit(1);
      const earmarkRows = existingTx
        ? []
        : await tx
            .select({ afterJson: auditLogs.afterJson })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.entityType, "goal"),
                eq(auditLogs.entityId, goal.id),
                eq(auditLogs.action, EARMARK_ACTION),
              ),
            );
      const earmarked = earmarkRows.some((row) => {
        try {
          return (JSON.parse(row.afterJson ?? "{}") as { sourceRef?: unknown }).sourceRef === sourceRef;
        } catch {
          return false;
        }
      });
      if (existingTx || earmarked) {
        const [current] = await tx.select().from(goals).where(eq(goals.id, goal.id)).limit(1);
        return { transactionId: existingTx?.id ?? null, goal: current, duplicate: true };
      }
    }

    if (input.preventOverdraft) {
      const curBalance = await computeWalletBalance(tx, wallet.id, wallet.openingBalance);
      if (curBalance < amount) {
        throw new ValidationError(
          `Saldo dompet ${wallet.name} tidak mencukupi untuk setoran tabungan (Saldo: Rp${curBalance.toLocaleString("id-ID")}, Setoran: Rp${amount.toLocaleString("id-ID")}).`,
        );
      }
    }

    let transactionId: number | null = null;

    if (hasTargetWallet) {
      // Record a transfer only when moving cash to a separate target wallet.
      const [txRow] = await tx
        .insert(transactions)
        .values({
          type: "transfer",
          merchant: `Setor Target: ${goal.name} ke ${targetWallet!.name}`,
          amount,
          transactionDate: txDate,
          category: tabunganCategory?.name ?? "Tabungan",
          categoryId: tabunganCategory?.id ?? null,
          walletId: wallet.id,
          toWalletId: targetWallet!.id,
          note: input.note?.trim() || `Setor dana ke target tabungan ${goal.name}`,
          source: input.source ?? "manual",
          sourceRef:
            sourceRef ?? `goal:${goal.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
        })
        .returning({ id: transactions.id });
      transactionId = txRow!.id;
    }

    const [updatedGoal] = await tx
      .update(goals)
      .set({
        currentAmount: sql`${goals.currentAmount} + ${amount}`,
        updatedAt: new Date(),
      })
      .where(eq(goals.id, goal.id))
      .returning();

    if (!hasTargetWallet) {
      // Earmarking inside the same/unlinked wallet preserves cash balance and net worth.
      await recordAuditLog(tx, {
        entityType: "goal",
        entityId: goal.id,
        action: EARMARK_ACTION,
        before: { currentAmount: goal.currentAmount },
        after: {
          currentAmount: updatedGoal!.currentAmount,
          amount,
          walletId: wallet.id,
          date: txDate,
          note: input.note?.trim() || null,
          ...(sourceRef ? { sourceRef, source: input.source ?? "manual" } : {}),
        },
      });
    }

    return { transactionId, goal: updatedGoal, duplicate: false };
  });
}