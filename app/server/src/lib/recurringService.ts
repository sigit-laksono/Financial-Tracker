import { eq } from "drizzle-orm";
import type { z } from "zod";
import type {
  createRecurringRuleSchema,
  payRecurringRuleSchema,
  updateRecurringRuleSchema,
} from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { categories, recurringRules, transactions, wallets } from "../db/schema";
import { recordAuditLog } from "./auditService";
import { getCreditCardLimitStatus } from "./ccLimit";
import { ccCycleForDate, jakartaToday, periodForDate } from "./dates";
import { DomainError, NotFoundError, ValidationError } from "./errors";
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

export async function createRecurringRule(
  db: AppDb,
  input: z.output<typeof createRecurringRuleSchema>,
  options?: { auditAction?: string; auditSource?: string },
) {
  const [wallet] = await db
    .select()
    .from(wallets)
    .where(eq(wallets.id, input.walletId))
    .limit(1);
  if (!wallet) throw new NotFoundError("Dompet pembayaran tidak ditemukan.");

  const expenseCats = await db.select().from(categories).where(eq(categories.type, "expense"));
  const matchedCategory = expenseCats.find(
    (cat) => cat.name.trim().toLowerCase() === input.category.trim().toLowerCase(),
  );
  const canonicalCategory = matchedCategory?.name ?? input.category;
  const categoryId = matchedCategory?.id ?? null;

  const [inserted] = await db
    .insert(recurringRules)
    .values({
      merchant: input.merchant,
      amount: input.amount,
      category: canonicalCategory,
      categoryId,
      walletId: wallet.id,
      dueDay: input.dueDay,
      isActive: input.isActive ?? true,
    })
    .returning();

  if (!inserted) {
    throw new DomainError("Gagal menyimpan aturan tagihan rutin.", 500, "INTERNAL_ERROR");
  }

  await recordAuditLog(db, {
    entityType: "recurring_rule",
    entityId: inserted.id,
    action: options?.auditAction ?? "create",
    before: null,
    after: {
      ...(options?.auditSource ? { source: options.auditSource } : {}),
      merchant: inserted.merchant,
      amount: inserted.amount,
      category: inserted.category,
      walletId: inserted.walletId,
      dueDay: inserted.dueDay,
    },
  });

  return {
    ...inserted,
    walletName: wallet.name,
    createdAt: inserted.createdAt.toISOString(),
  };
}

export async function updateRecurringRule(
  db: AppDb,
  id: number,
  input: z.output<typeof updateRecurringRuleSchema>,
  options?: { auditAction?: string; auditSource?: string },
) {
  const [existing] = await db
    .select()
    .from(recurringRules)
    .where(eq(recurringRules.id, id))
    .limit(1);
  if (!existing) throw new NotFoundError("Aturan tagihan rutin tidak ditemukan.");

  let nextCategoryId = existing.categoryId;
  let nextCategoryName = existing.category;
  if (input.category !== undefined) {
    const expenseCats = await db.select().from(categories).where(eq(categories.type, "expense"));
    const matched = expenseCats.find(
      (cat) => cat.name.trim().toLowerCase() === input.category!.trim().toLowerCase(),
    );
    if (matched) {
      nextCategoryName = matched.name;
      nextCategoryId = matched.id;
    } else {
      nextCategoryName = input.category;
      nextCategoryId = null;
    }
  }

  if (input.walletId !== undefined) {
    const [w] = await db
      .select()
      .from(wallets)
      .where(eq(wallets.id, input.walletId))
      .limit(1);
    if (!w) throw new NotFoundError("Dompet tidak ditemukan.");
  }

  const [updated] = await db
    .update(recurringRules)
    .set({
      ...input,
      category: nextCategoryName,
      categoryId: nextCategoryId,
    })
    .where(eq(recurringRules.id, id))
    .returning();

  await recordAuditLog(db, {
    entityType: "recurring_rule",
    entityId: id,
    action: options?.auditAction ?? "update",
    before: {
      merchant: existing.merchant,
      amount: existing.amount,
      category: existing.category,
      walletId: existing.walletId,
      dueDay: existing.dueDay,
      isActive: existing.isActive,
    },
    after: {
      ...(options?.auditSource ? { source: options.auditSource } : {}),
      merchant: updated?.merchant ?? existing.merchant,
      amount: updated?.amount ?? existing.amount,
      category: nextCategoryName,
      walletId: updated?.walletId ?? existing.walletId,
      dueDay: updated?.dueDay ?? existing.dueDay,
      isActive: updated?.isActive ?? existing.isActive,
    },
  });

  return updated;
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