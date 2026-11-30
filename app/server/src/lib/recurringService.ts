import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { payRecurringRuleSchema } from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { recurringRules, transactions, wallets } from "../db/schema";
import { getCreditCardLimitStatus } from "./ccLimit";
import { ccCycleForDate, jakartaToday, periodForDate } from "./dates";
import { NotFoundError, ValidationError } from "./errors";
import { lockLedger } from "./ledgerLock";
import { getSettings } from "./settingsService";

export async function listRecurringRules(db: AppDb) {
  const [rules, allWallets] = await Promise.all([
    db.select().from(recurringRules).orderBy(recurringRules.dueDay),
    db.select().from(wallets),
  ]);
  const walletMap = new Map(allWallets.map((w) => [w.id, w.name]));

  return rules.map((r) => ({
    ...r,
    walletName: walletMap.get(r.walletId) ?? "Dompet",
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Gajian period a recurring payment defaults to when none is given. */
export async function currentRecurringPeriod(db: AppDb, today = jakartaToday()): Promise<string> {
  const settings = await getSettings(db);
  return periodForDate(today, "gajian", settings.gajianStartDay, settings.cardCutoffDay);
}

/**
 * Pays a recurring bill for one period. Idempotent per (rule, period) through
 * sourceRef `recurring-{id}-{period}`: paying again returns `alreadyPaid: true`.
 */
export async function payRecurringRule(
  db: AppDb,
  id: number,
  input: z.output<typeof payRecurringRuleSchema>,
) {
  const [rule] = await db.select().from(recurringRules).where(eq(recurringRules.id, id)).limit(1);
  if (!rule) throw new NotFoundError("Aturan tagihan rutin tidak ditemukan.");
  if (!rule.isActive) {
    throw new ValidationError("Aturan tagihan rutin sudah dinonaktifkan.");
  }

  const today = jakartaToday();
  const settings = await getSettings(db);
  const targetPeriod =
    input.period ?? periodForDate(today, "gajian", settings.gajianStartDay, settings.cardCutoffDay);

  const sourceRef = `recurring-${rule.id}-${targetPeriod}`;
  const payWalletId = input.walletId ?? rule.walletId;
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, payWalletId)).limit(1);
  if (!wallet) throw new NotFoundError("Dompet pembayaran tidak ditemukan.");
  if (!wallet.isActive) {
    throw new ValidationError("Dompet pembayaran sedang tidak aktif.");
  }

  const txDate = input.transactionDate ?? today;
  const payAmount = input.amount ?? rule.amount;
  const ccCycleKey =
    wallet.type === "credit_card"
      ? ccCycleForDate(txDate, wallet.cutoffDay ?? settings.cardCutoffDay)
      : null;

  const result = await db.transaction(async (tx) => {
    await lockLedger(tx);
    const [existingTx] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.sourceRef, sourceRef))
      .limit(1);

    if (existingTx) {
      return { alreadyPaid: true as const, transactionId: existingTx.id };
    }

    if (wallet.type === "credit_card") {
      const limitStatus = await getCreditCardLimitStatus(tx, wallet.id);
      if (payAmount > limitStatus.availableLimit) {
        throw new ValidationError(
          `Tagihan melebihi sisa limit ${limitStatus.walletName} (Sisa limit: Rp${limitStatus.availableLimit.toLocaleString("id-ID")}).`,
        );
      }
    }

    const [insertedTx] = await tx
      .insert(transactions)
      .values({
        type: "expense",
        merchant: rule.merchant,
        amount: payAmount,
        transactionDate: txDate,
        category: rule.category,
        categoryId: rule.categoryId,
        walletId: wallet.id,
        ccCycleKey,
        note: input.note?.trim() || `Pembayaran tagihan rutin periode ${targetPeriod}`,
        source: "system",
        sourceRef,
      })
      .onConflictDoNothing({ target: transactions.sourceRef })
      .returning({ id: transactions.id });

    if (!insertedTx) {
      const [conflictTx] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.sourceRef, sourceRef))
        .limit(1);
      return { alreadyPaid: true as const, transactionId: conflictTx!.id };
    }

    await tx
      .update(recurringRules)
      .set({ lastPaidPeriod: targetPeriod })
      .where(eq(recurringRules.id, id));

    return { alreadyPaid: false as const, transactionId: insertedTx.id };
  });

  return { ...result, period: targetPeriod };
}