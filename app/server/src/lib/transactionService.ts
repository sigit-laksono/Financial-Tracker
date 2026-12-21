import { and, desc, eq, gte, inArray, isNull, like, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  type createTxSchema,
  isoDateSchema,
  MAX_PG_INT,
  type updateTxSchema,
} from "../../../shared/src/schemas";
import { TRANSACTION_TYPES, type TransactionSource } from "../../../shared/src/types";
import type { AppDb } from "../db";
import {
  categories,
  debtAccounts,
  installments,
  recurringRules,
  settlementAllocations,
  transactionSplits,
  transactions,
  wallets,
} from "../db/schema";
import { recordAuditLog } from "./auditService";
import { getCreditCardLimitStatus } from "./ccLimit";
import { ccCycleForDate, periodBounds } from "./dates";
import { reopenDebtAccountsIfNeeded } from "./debtEngine";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "./errors";
import { adjustGoalProgress, goalIdFromSourceRef, revertGoalContributions } from "./goalLedger";
import { lockLedger } from "./ledgerLock";
import { getSettings } from "./settingsService";

export const listTransactionsQuerySchema = z.object({
  start: isoDateSchema.optional(),
  end: isoDateSchema.optional(),
  walletId: z.coerce.number().int().positive().max(MAX_PG_INT).optional(),
  type: z.enum(TRANSACTION_TYPES).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursorDate: isoDateSchema.optional(),
  cursorId: z.coerce.number().int().positive().max(MAX_PG_INT).optional(),
});

export type ListTransactionsQuery = z.output<typeof listTransactionsQuerySchema>;

export async function listTransactions(db: AppDb, q: ListTransactionsQuery) {
  const baseFilters: SQL[] = [];
  if (q.start) baseFilters.push(gte(transactions.transactionDate, q.start));
  if (q.end) baseFilters.push(lte(transactions.transactionDate, q.end));
  if (q.walletId) {
    baseFilters.push(
      or(eq(transactions.walletId, q.walletId), eq(transactions.toWalletId, q.walletId))!,
    );
  }
  if (q.type) baseFilters.push(eq(transactions.type, q.type));
  if (q.category) baseFilters.push(eq(transactions.category, q.category));
  if (q.search) {
    const pattern = `%${q.search.toLowerCase()}%`;
    baseFilters.push(
      or(
        sql`LOWER(${transactions.merchant}) LIKE ${pattern}`,
        sql`LOWER(${transactions.category}) LIKE ${pattern}`,
        sql`LOWER(COALESCE(${transactions.note}, '')) LIKE ${pattern}`,
      )!,
    );
  }

  const whereBase = baseFilters.length > 0 ? and(...baseFilters) : undefined;
  const cursorFilter =
    q.cursorDate && q.cursorId
      ? or(
          lt(transactions.transactionDate, q.cursorDate),
          and(eq(transactions.transactionDate, q.cursorDate), lt(transactions.id, q.cursorId)),
        )
      : undefined;
  const wherePaginated =
    whereBase && cursorFilter ? and(whereBase, cursorFilter) : (cursorFilter ?? whereBase);

  const [walletRows, settings, countRow, rows] = await Promise.all([
    db.select().from(wallets),
    getSettings(db),
    db.select({ count: sql<number>`COUNT(*)` }).from(transactions).where(whereBase),
    db
      .select()
      .from(transactions)
      .where(wherePaginated)
      .orderBy(desc(transactions.transactionDate), desc(transactions.id))
      .limit(q.limit + 1),
  ]);

  const hasMore = rows.length > q.limit;
  const pageRows = hasMore ? rows.slice(0, q.limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow ? { cursorDate: lastRow.transactionDate, cursorId: lastRow.id } : null;

  const walletById = new Map(walletRows.map((w) => [w.id, w]));
  const ccWallets = walletRows.filter((w) => w.type === "credit_card");
  const ccWalletMap = new Map(ccWallets.map((w) => [w.id, w]));

  const unbilledStartByWalletId = new Map<number, string>();
  if (q.end) {
    for (const card of ccWallets) {
      const cutoff = card.cutoffDay ?? settings.cardCutoffDay;
      const endCcCycle = ccCycleForDate(q.end, cutoff);
      const endCcBounds = periodBounds(endCcCycle, "cc", settings.gajianStartDay, cutoff);
      if (q.end < endCcBounds.end) {
        const startKey = q.start && endCcBounds.start < q.start ? q.start : endCcBounds.start;
        unbilledStartByWalletId.set(card.id, startKey);
      }
    }
  }

  const pageTxIds = pageRows.map((tx) => tx.id);
  const transferGroupIds = pageRows
    .map((tx) => tx.transferGroupId)
    .filter((gid): gid is string => Boolean(gid));

  const [splitRows, feeRows] = await Promise.all([
    pageTxIds.length > 0
      ? db
          .select()
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, pageTxIds))
      : [],
    transferGroupIds.length > 0
      ? db
          .select()
          .from(transactions)
          .where(
            and(
              inArray(transactions.transferGroupId, transferGroupIds),
              eq(transactions.type, "expense"),
              eq(transactions.category, "Biaya Bank"),
            ),
          )
      : [],
  ]);

  const splitsByTxId = new Map<
    number,
    Array<{
      id: number;
      category: string;
      categoryId: number | null;
      amount: number;
      note: string | null;
    }>
  >();
  for (const s of splitRows) {
    const arr = splitsByTxId.get(s.transactionId) ?? [];
    arr.push({
      id: s.id,
      category: s.category,
      categoryId: s.categoryId,
      amount: s.amount,
      note: s.note,
    });
    splitsByTxId.set(s.transactionId, arr);
  }

  const feeByGroupId = new Map<string, { id: number; amount: number }>();
  for (const f of feeRows) {
    if (f.transferGroupId) {
      feeByGroupId.set(f.transferGroupId, { id: f.id, amount: f.amount });
    }
  }

  const items = pageRows.map((tx) => {
    const srcWallet = walletById.get(tx.walletId);
    const dstWallet = tx.toWalletId ? walletById.get(tx.toWalletId) : null;
    const card = ccWalletMap.get(tx.walletId);
    const cardUnbilledStartKey = card ? unbilledStartByWalletId.get(card.id) : null;
    const effectiveCcDate = tx.postingDate ?? tx.transactionDate;
    const isUnbilledCc = Boolean(
      card &&
        cardUnbilledStartKey &&
        tx.type === "expense" &&
        !tx.isConvertedToInstallment &&
        effectiveCcDate >= cardUnbilledStartKey &&
        (!q.end || effectiveCcDate <= q.end),
    );
    const linkedFeeTransaction =
      tx.transferGroupId && tx.type === "transfer"
        ? (feeByGroupId.get(tx.transferGroupId) ?? null)
        : null;
    return {
      ...tx,
      walletName: srcWallet?.name ?? "Dompet",
      walletType: srcWallet?.type ?? "bank",
      toWalletName: dstWallet?.name ?? null,
      isUnbilledCc,
      splits: splitsByTxId.get(tx.id) ?? undefined,
      linkedFeeTransaction,
      createdAt: tx.createdAt.toISOString(),
      updatedAt: tx.updatedAt.toISOString(),
    };
  });

  return {
    items,
    nextCursor,
    totalCount: Number(countRow[0]?.count ?? 0),
  };
}

/**
 * Input of createTransaction. `source` is widened beyond the public createTxSchema so trusted
 * server-side callers (e.g. the MCP adapter) can tag rows; web clients still go through the schema.
 */
export type CreateTransactionInput = Omit<z.output<typeof createTxSchema>, "source"> & {
  source: TransactionSource;
};

/** Records an expense/income. Returns `duplicate: true` when `sourceRef` was already recorded. */
export async function createTransaction(
  db: AppDb,
  input: CreateTransactionInput,
): Promise<{ id: number; duplicate: boolean }> {
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, input.walletId)).limit(1);
  if (!wallet) throw new NotFoundError("Dompet tidak ditemukan.");
  if (wallet.type === "credit_card" && input.type === "income") {
    throw new ValidationError("Pemasukan tidak dapat dicatat ke dompet kartu kredit.");
  }

  const allCats = await db.select().from(categories).where(eq(categories.type, input.type));
  const matchedCategory = allCats.find(
    (cat) => cat.name.trim().toLowerCase() === input.category.toLowerCase(),
  );
  if (!matchedCategory) {
    throw new ValidationError("Kategori tidak ditemukan untuk tipe transaksi ini.");
  }

  const splits = input.splits;
  if (splits && splits.length > 0) {
    const sumSplits = splits.reduce((sum, s) => sum + s.amount, 0);
    if (sumSplits !== input.amount) {
      throw new ValidationError("Total pecahan kategori harus sama persis dengan nominal transaksi.");
    }
    for (const s of splits) {
      const found = allCats.find(
        (cat) => cat.name.trim().toLowerCase() === s.category.trim().toLowerCase(),
      );
      if (!found) {
        throw new ValidationError(
          `Kategori '${s.category}' tidak ditemukan untuk tipe transaksi ini.`,
        );
      }
    }
  }

  const firstSplit = splits && splits.length > 0 ? splits[0] : undefined;
  const primaryCategory = firstSplit ? firstSplit.category : matchedCategory.name;
  const primaryCategoryId = firstSplit
    ? (allCats.find(
        (cat) => cat.name.trim().toLowerCase() === firstSplit.category.trim().toLowerCase(),
      )?.id ?? matchedCategory.id)
    : matchedCategory.id;

  const sourceRef = input.sourceRef?.trim() || null;
  const postingDate = input.postingDate ?? null;
  const settings = await getSettings(db);
  const cutoff = wallet.cutoffDay ?? settings.cardCutoffDay;
  const ccCycleKey =
    wallet.type === "credit_card" ? ccCycleForDate(postingDate ?? input.transactionDate, cutoff) : null;

  const result = await db.transaction(async (tx) => {
    await lockLedger(tx);
    // A retry must report the first result even if the limit has filled up since.
    if (sourceRef) {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.sourceRef, sourceRef))
        .limit(1);
      if (existing) return { id: existing.id, duplicate: true };
    }

    if (input.type === "expense" && wallet.type === "credit_card") {
      const limitStatus = await getCreditCardLimitStatus(tx, wallet.id);
      if (input.amount > limitStatus.availableLimit) {
        throw new ValidationError(
          `Transaksi melebihi sisa limit ${limitStatus.walletName} (Sisa limit: Rp${limitStatus.availableLimit.toLocaleString("id-ID")}, Terpakai: Rp${limitStatus.limitUsed.toLocaleString("id-ID")} dari Rp${limitStatus.creditLimit.toLocaleString("id-ID")}).`,
        );
      }
    }

    const [inserted] = await tx
      .insert(transactions)
      .values({
        type: input.type,
        merchant: input.merchant,
        amount: input.amount,
        transactionDate: input.transactionDate,
        postingDate,
        originalAmount: input.originalAmount ?? null,
        currency: input.currency ?? null,
        exchangeRate: input.exchangeRate ?? null,
        category: primaryCategory,
        categoryId: primaryCategoryId,
        walletId: wallet.id,
        note: input.note?.trim() || null,
        ccCycleKey,
        source: input.source,
        sourceRef,
      })
      .onConflictDoNothing({ target: transactions.sourceRef })
      .returning({ id: transactions.id });

    if (!inserted) return null;

    if (splits && splits.length > 0) {
      for (const s of splits) {
        const cat = allCats.find(
          (c) => c.name.trim().toLowerCase() === s.category.trim().toLowerCase(),
        );
        await tx.insert(transactionSplits).values({
          transactionId: inserted.id,
          category: cat?.name ?? s.category,
          categoryId: cat?.id ?? null,
          amount: s.amount,
          note: s.note?.trim() || null,
        });
      }
    }

    return { id: inserted.id, duplicate: false };
  });

  if (result) return result;

  if (sourceRef) {
    const [existing] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.sourceRef, sourceRef))
      .limit(1);
    if (existing) return { id: existing.id, duplicate: true };
  }

  throw new DomainError("Gagal menyimpan transaksi.", 500, "INTERNAL_ERROR");
}

export async function findPotentialDuplicateTransactions(
  db: AppDb,
  params: {
    type: "expense" | "income";
    merchant: string;
    amount: number;
    transactionDate: string;
    sourceRef?: string | null;
  },
) {
  if (params.sourceRef) {
    const [byRef] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.sourceRef, params.sourceRef))
      .limit(1);
    if (byRef) return [];
  }

  const normalizedMerchant = params.merchant.trim().toLowerCase();
  return await db
    .select({
      id: transactions.id,
      type: transactions.type,
      merchant: transactions.merchant,
      amount: transactions.amount,
      transactionDate: transactions.transactionDate,
      walletId: transactions.walletId,
      category: transactions.category,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.type, params.type),
        eq(transactions.amount, params.amount),
        eq(transactions.transactionDate, params.transactionDate),
        sql`LOWER(TRIM(${transactions.merchant})) = ${normalizedMerchant}`,
      ),
    )
    .limit(5);
}

export async function getTransactionById(db: AppDb, id: number) {
  const [tx] = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  if (!tx) throw new NotFoundError("Transaksi tidak ditemukan.");

  const walletIds = [tx.walletId, ...(tx.toWalletId ? [tx.toWalletId] : [])];
  const [walletRows, splitRows, feeRows] = await Promise.all([
    db.select().from(wallets).where(inArray(wallets.id, walletIds)),
    db.select().from(transactionSplits).where(eq(transactionSplits.transactionId, id)),
    tx.transferGroupId && tx.type === "transfer"
      ? db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, tx.transferGroupId),
              eq(transactions.type, "expense"),
              eq(transactions.category, "Biaya Bank"),
            ),
          )
          .limit(1)
      : Promise.resolve([]),
  ]);

  const walletById = new Map(walletRows.map((w) => [w.id, w]));
  const srcWallet = walletById.get(tx.walletId);
  const dstWallet = tx.toWalletId ? walletById.get(tx.toWalletId) : null;
  const feeRow = feeRows[0] ?? null;

  return {
    ...tx,
    walletName: srcWallet?.name ?? "Dompet",
    walletType: srcWallet?.type ?? "bank",
    toWalletName: dstWallet?.name ?? null,
    splits:
      splitRows.length > 0
        ? splitRows.map((s) => ({
            id: s.id,
            category: s.category,
            categoryId: s.categoryId,
            amount: s.amount,
            note: s.note,
          }))
        : undefined,
    linkedFeeTransaction: feeRow ? { id: feeRow.id, amount: feeRow.amount } : null,
    createdAt: tx.createdAt.toISOString(),
    updatedAt: tx.updatedAt.toISOString(),
  };
}

export type UpdateTransactionInput = z.output<typeof updateTxSchema>;

export async function updateTransaction(
  db: AppDb,
  id: number,
  input: UpdateTransactionInput,
  options?: { auditAction?: string; auditSource?: string },
): Promise<{ ok: true; id: number }> {
  const [existing] = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  if (!existing) throw new NotFoundError("Transaksi tidak ditemukan.");

  const auditAction = options?.auditAction ?? "update";
  const sourceTag = options?.auditSource ? { source: options.auditSource } : {};

  if (existing.type === "transfer") {
    if (input.type !== undefined && input.type !== "transfer") {
      throw new ValidationError(
        "Transaksi transfer tidak dapat diubah menjadi pemasukan atau pengeluaran.",
      );
    }

    const nextFromWalletId = input.walletId ?? existing.walletId;
    const nextToWalletId = input.toWalletId ?? existing.toWalletId;
    if (!nextToWalletId || nextFromWalletId === nextToWalletId) {
      throw new ValidationError("Dompet asal dan tujuan tidak boleh sama.");
    }
    const [fromW] = await db
      .select()
      .from(wallets)
      .where(eq(wallets.id, nextFromWalletId))
      .limit(1);
    const [toW] = await db.select().from(wallets).where(eq(wallets.id, nextToWalletId)).limit(1);
    if (!fromW || !toW) throw new NotFoundError("Dompet tidak ditemukan.");
    if (fromW.type === "credit_card" || toW.type === "credit_card") {
      throw new ValidationError("Transfer hanya berlaku antar dompet kas, bank, atau e-wallet.");
    }

    const nextAmount = input.amount ?? existing.amount;
    const nextDate = input.transactionDate ?? existing.transactionDate;
    // Keep the stored label (e.g. "Setor Target: ...") unless the user typed a new one.
    const nextMerchant = input.merchant?.trim() || existing.merchant || `Transfer ke ${toW.name}`;
    const nextNote = input.note !== undefined ? input.note?.trim() || null : existing.note;

    await db.transaction(async (tx) => {
      await lockLedger(tx);
      const needsNewGroupId =
        !existing.transferGroupId && input.adminFee !== undefined && input.adminFee > 0;
      const effectiveGroupId =
        existing.transferGroupId ?? (needsNewGroupId ? crypto.randomUUID() : null);

      await tx
        .update(transactions)
        .set({
          merchant: nextMerchant,
          amount: nextAmount,
          transactionDate: nextDate,
          walletId: nextFromWalletId,
          toWalletId: nextToWalletId,
          transferGroupId: effectiveGroupId,
          note: nextNote,
          updatedAt: new Date(),
        })
        .where(eq(transactions.id, id));

      // A goal contribution's amount is also the goal's progress; keep them in step.
      const goalId = goalIdFromSourceRef(existing.sourceRef);
      if (goalId !== null) {
        await adjustGoalProgress(tx, goalId, nextAmount - existing.amount);
      }

      if (effectiveGroupId) {
        const [feeRow] = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, effectiveGroupId),
              eq(transactions.type, "expense"),
            ),
          )
          .limit(1);

        if (input.adminFee !== undefined) {
          if (input.adminFee === 0) {
            if (feeRow) {
              await tx.delete(transactions).where(eq(transactions.id, feeRow.id));
            }
          } else if (feeRow) {
            await tx
              .update(transactions)
              .set({
                amount: input.adminFee,
                transactionDate: nextDate,
                walletId: nextFromWalletId,
                merchant: `Biaya admin transfer ke ${toW.name}`,
                note: `Biaya admin untuk transfer Rp${nextAmount.toLocaleString("id-ID")}`,
                updatedAt: new Date(),
              })
              .where(eq(transactions.id, feeRow.id));
          } else {
            const [feeCategory] = await tx
              .select({ id: categories.id })
              .from(categories)
              .where(and(eq(categories.type, "expense"), eq(categories.name, "Biaya Bank")))
              .limit(1);

            await tx.insert(transactions).values({
              type: "expense",
              merchant: `Biaya admin transfer ke ${toW.name}`,
              amount: input.adminFee,
              transactionDate: nextDate,
              category: "Biaya Bank",
              categoryId: feeCategory?.id ?? null,
              walletId: nextFromWalletId,
              transferGroupId: effectiveGroupId,
              note: `Biaya admin untuk transfer Rp${nextAmount.toLocaleString("id-ID")}`,
              source: options?.auditSource === "mcp" ? "mcp" : "manual",
            });
          }
        } else if (feeRow) {
          await tx
            .update(transactions)
            .set({
              transactionDate: nextDate,
              walletId: nextFromWalletId,
              merchant: `Biaya admin transfer ke ${toW.name}`,
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, feeRow.id));
        }
      }

      await recordAuditLog(tx, {
        entityType: "transaction",
        entityId: id,
        action: auditAction,
        before: {
          type: existing.type,
          merchant: existing.merchant,
          amount: existing.amount,
          transactionDate: existing.transactionDate,
          walletId: existing.walletId,
          toWalletId: existing.toWalletId,
        },
        after: {
          ...sourceTag,
          type: existing.type,
          merchant: nextMerchant,
          amount: nextAmount,
          transactionDate: nextDate,
          walletId: nextFromWalletId,
          toWalletId: nextToWalletId,
        },
      });
    });

    return { ok: true, id };
  }

  if (existing.type !== "expense" && existing.type !== "income") {
    throw new ValidationError(
      "Transaksi pelunasan atau penyesuaian tidak dapat diedit langsung.",
    );
  }

  if (input.type === "transfer") {
    throw new ValidationError(
      "Transaksi pemasukan atau pengeluaran tidak dapat diubah menjadi transfer.",
    );
  }

  if (existing.isConvertedToInstallment) {
    const mutatesFinancialFacts =
      (input.amount !== undefined && input.amount !== existing.amount) ||
      (input.walletId !== undefined && input.walletId !== existing.walletId) ||
      (input.type !== undefined && input.type !== existing.type) ||
      (input.transactionDate !== undefined && input.transactionDate !== existing.transactionDate) ||
      (input.postingDate !== undefined && input.postingDate !== existing.postingDate);
    if (mutatesFinancialFacts) {
      throw new ConflictError(
        "Transaksi Split Pay tidak dapat diubah nominal, tanggal, tipe, atau dompetnya.",
      );
    }
  }

  const nextType =
    (input.type as "expense" | "income" | undefined) ?? (existing.type as "expense" | "income");
  const nextCategory = input.category ?? existing.category;
  const nextWalletId = input.walletId ?? existing.walletId;
  const nextDate = input.transactionDate ?? existing.transactionDate;
  const nextPostingDate =
    input.postingDate !== undefined ? input.postingDate : existing.postingDate;
  const nextOriginalAmount =
    input.originalAmount !== undefined ? input.originalAmount : existing.originalAmount;
  const nextCurrency = input.currency !== undefined ? input.currency : existing.currency;
  const nextExchangeRate =
    input.exchangeRate !== undefined ? input.exchangeRate : existing.exchangeRate;
  const nextAmount = input.amount ?? existing.amount;
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, nextWalletId)).limit(1);
  if (!wallet) throw new NotFoundError("Dompet tidak ditemukan.");
  if (wallet.type === "credit_card" && nextType === "income") {
    throw new ValidationError("Pemasukan tidak dapat dicatat ke dompet kartu kredit.");
  }

  const allCats = await db.select().from(categories).where(eq(categories.type, nextType));

  let canonicalCategory = nextCategory;
  let nextCategoryId = existing.categoryId;
  if (input.category !== undefined || input.type !== undefined) {
    const matchedCategory = allCats.find(
      (cat) => cat.name.trim().toLowerCase() === nextCategory.trim().toLowerCase(),
    );
    if (!matchedCategory) {
      throw new ValidationError("Kategori tidak ditemukan untuk tipe transaksi ini.");
    }
    canonicalCategory = matchedCategory.name;
    nextCategoryId = matchedCategory.id;
  }

  const splits = input.splits;
  const existingSplits = await db
    .select({ id: transactionSplits.id })
    .from(transactionSplits)
    .where(eq(transactionSplits.transactionId, id));
  const hasExistingSplits = existingSplits.length > 0;
  let shouldClearSplits = false;

  if (splits === undefined && hasExistingSplits) {
    if (input.amount !== undefined && input.amount !== existing.amount) {
      throw new ValidationError(
        "Nominal transaksi dengan pecahan kategori hanya dapat diubah bersama daftar pecahan terbaru.",
      );
    }
    const typeChangedToIncome = nextType === "income" && existing.type !== "income";
    const categoryExplicitlyChanged =
      input.category !== undefined &&
      canonicalCategory.trim().toLowerCase() !== existing.category.trim().toLowerCase();
    if (typeChangedToIncome || categoryExplicitlyChanged) {
      shouldClearSplits = true;
    }
  }

  if (splits !== undefined && splits.length > 0) {
    const sumSplits = splits.reduce((sum, s) => sum + s.amount, 0);
    if (sumSplits !== nextAmount) {
      throw new ValidationError("Total pecahan kategori harus sama persis dengan nominal transaksi.");
    }
    for (const s of splits) {
      const found = allCats.find(
        (cat) => cat.name.trim().toLowerCase() === s.category.trim().toLowerCase(),
      );
      if (!found) {
        throw new ValidationError(
          `Kategori '${s.category}' tidak ditemukan untuk tipe transaksi ini.`,
        );
      }
    }
    const firstSplit = splits[0];
    if (firstSplit) {
      canonicalCategory = firstSplit.category;
      nextCategoryId =
        allCats.find((c) => c.name.trim().toLowerCase() === firstSplit.category.trim().toLowerCase())
          ?.id ?? null;
    }
  }

  const settings = await getSettings(db);
  const ccCycleKey =
    wallet.type === "credit_card"
      ? ccCycleForDate(nextPostingDate ?? nextDate, wallet.cutoffDay ?? settings.cardCutoffDay)
      : null;

  await db.transaction(async (tx) => {
    await lockLedger(tx);
    if (
      nextType === "expense" &&
      wallet.type === "credit_card" &&
      !existing.isConvertedToInstallment &&
      ccCycleKey
    ) {
      const limitStatus = await getCreditCardLimitStatus(tx, wallet.id);
      const oldCycle =
        existing.type === "expense" &&
        existing.walletId === wallet.id &&
        !existing.isConvertedToInstallment
          ? existing.ccCycleKey
          : null;
      const cyclesToCheck = [
        ...new Set([oldCycle, ccCycleKey].filter((c): c is string => Boolean(c))),
      ];
      const allCcRows = await tx
        .select({ id: wallets.id })
        .from(wallets)
        .where(eq(wallets.type, "credit_card"));
      const isSingleCc = allCcRows.length <= 1;

      let deltaLimit = 0;
      for (const cKey of cyclesToCheck) {
        const isLegacy = Boolean(
          settings.legacySettledBeforeCycle && cKey <= settings.legacySettledBeforeCycle,
        );
        if (isLegacy) continue;

        const [spendRow] = await tx
          .select({ total: sql<number>`COALESCE(SUM(${transactions.amount}), 0)` })
          .from(transactions)
          .where(
            and(
              eq(transactions.walletId, wallet.id),
              eq(transactions.type, "expense"),
              eq(transactions.isConvertedToInstallment, false),
              eq(transactions.ccCycleKey, cKey),
            ),
          );
        const [settledRow] = await tx
          .select({ total: sql<number>`COALESCE(SUM(${settlementAllocations.allocatedAmount}), 0)` })
          .from(settlementAllocations)
          .where(
            and(
              eq(settlementAllocations.targetType, "cc_cycle"),
              eq(settlementAllocations.ccCycleKey, cKey),
              isSingleCc
                ? or(
                    eq(settlementAllocations.ccWalletId, wallet.id),
                    isNull(settlementAllocations.ccWalletId),
                  )
                : eq(settlementAllocations.ccWalletId, wallet.id),
            ),
          );
        const spendBefore = Number(spendRow?.total ?? 0);
        const settled = Number(settledRow?.total ?? 0);
        const unpaidBefore = Math.max(0, spendBefore - settled);
        const spendAfter =
          spendBefore -
          (cKey === oldCycle ? existing.amount : 0) +
          (cKey === ccCycleKey ? nextAmount : 0);
        const unpaidAfter = Math.max(0, spendAfter - settled);
        deltaLimit += unpaidAfter - unpaidBefore;
      }

      const nextLimitUsed = limitStatus.limitUsed + deltaLimit;
      if (deltaLimit > 0 && nextLimitUsed > limitStatus.creditLimit) {
        const effectiveAvailable = Math.max(
          0,
          limitStatus.creditLimit -
            (limitStatus.limitUsed - (oldCycle === ccCycleKey ? existing.amount : 0)),
        );
        throw new ValidationError(
          `Transaksi melebihi sisa limit ${limitStatus.walletName} (Sisa limit tersedia: Rp${effectiveAvailable.toLocaleString("id-ID")}, Limit kartu: Rp${limitStatus.creditLimit.toLocaleString("id-ID")}).`,
        );
      }
    }

    await tx
      .update(transactions)
      .set({
        merchant: input.merchant ?? existing.merchant,
        amount: nextAmount,
        transactionDate: nextDate,
        postingDate: nextPostingDate,
        originalAmount: nextOriginalAmount,
        currency: nextCurrency,
        exchangeRate: nextExchangeRate,
        walletId: nextWalletId,
        type: nextType,
        category: canonicalCategory,
        categoryId: nextCategoryId,
        note: input.note !== undefined ? input.note : existing.note,
        ccCycleKey,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, id));

    if (shouldClearSplits) {
      await tx.delete(transactionSplits).where(eq(transactionSplits.transactionId, id));
    } else if (splits !== undefined) {
      await tx.delete(transactionSplits).where(eq(transactionSplits.transactionId, id));
      if (splits.length > 0) {
        for (const s of splits) {
          const found = allCats.find(
            (c) => c.name.trim().toLowerCase() === s.category.trim().toLowerCase(),
          );
          await tx.insert(transactionSplits).values({
            transactionId: id,
            category: found?.name ?? s.category,
            categoryId: found?.id ?? null,
            amount: s.amount,
            note: s.note?.trim() || null,
          });
        }
      }
    }

    await recordAuditLog(tx, {
      entityType: "transaction",
      entityId: id,
      action: auditAction,
      before: {
        type: existing.type,
        merchant: existing.merchant,
        amount: existing.amount,
        transactionDate: existing.transactionDate,
        category: existing.category,
        walletId: existing.walletId,
      },
      after: {
        ...sourceTag,
        type: nextType,
        merchant: input.merchant ?? existing.merchant,
        amount: nextAmount,
        transactionDate: nextDate,
        category: canonicalCategory,
        walletId: nextWalletId,
      },
    });
  });

  return { ok: true, id };
}

export async function deleteTransaction(
  db: AppDb,
  id: number,
  options?: { auditAction?: string; auditSource?: string },
): Promise<{ ok: true; id: number }> {
  await db.transaction(async (tx) => {
    await lockLedger(tx);
    const [existing] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, id))
      .limit(1);
    if (!existing) throw new NotFoundError("Transaksi tidak ditemukan.");

    if (existing.isConvertedToInstallment && existing.convertedAccountId) {
      const [linkedAccount] = await tx
        .select({ id: debtAccounts.id })
        .from(debtAccounts)
        .where(eq(debtAccounts.id, existing.convertedAccountId))
        .limit(1);
      if (linkedAccount) {
        throw new ConflictError(
          "Transaksi sudah menjadi akun cicilan Split Pay. Hapus atau tutup akun cicilannya terlebih dahulu.",
        );
      }
    }

    if (
      existing.type === "settlement" ||
      existing.type === "debt_collection" ||
      (existing.type === "income" && existing.sourceRef?.startsWith("salary-"))
    ) {
      const linkedInstallments = await tx
        .select({ accountId: installments.accountId })
        .from(installments)
        .where(eq(installments.settlementTransactionId, id));
      const affectedAccountIds = [...new Set(linkedInstallments.map((i) => i.accountId))];

      await tx
        .update(installments)
        .set({
          status: "upcoming",
          actualAmount: null,
          paidAt: null,
          settlementTransactionId: null,
        })
        .where(eq(installments.settlementTransactionId, id));

      await tx
        .delete(settlementAllocations)
        .where(eq(settlementAllocations.settlementTransactionId, id));

      await reopenDebtAccountsIfNeeded(tx, affectedAccountIds);
    }

    if (existing.type === "transfer" && existing.transferGroupId) {
      await tx
        .delete(transactions)
        .where(eq(transactions.transferGroupId, existing.transferGroupId));
    } else {
      await tx.delete(transactions).where(eq(transactions.id, id));
    }

    if (existing.sourceRef?.startsWith("recurring-")) {
      const match = /^recurring-(\d+)-(\d{4}-\d{2})$/.exec(existing.sourceRef);
      if (match) {
        const ruleId = Number(match[1]);
        const remainingRecurring = await tx
          .select({ sourceRef: transactions.sourceRef })
          .from(transactions)
          .where(like(transactions.sourceRef, `recurring-${ruleId}-%`));
        const remainingPeriods = remainingRecurring
          .map((r) => {
            const m = /^recurring-\d+-(\d{4}-\d{2})$/.exec(r.sourceRef ?? "");
            return m ? m[1]! : null;
          })
          .filter((p): p is string => Boolean(p))
          .sort();
        const nextLastPaidPeriod =
          remainingPeriods.length > 0 ? remainingPeriods[remainingPeriods.length - 1]! : null;
        await tx
          .update(recurringRules)
          .set({ lastPaidPeriod: nextLastPaidPeriod })
          .where(eq(recurringRules.id, ruleId));
      }
    }

    if (existing.sourceRef?.startsWith("goal:") && existing.type === "transfer") {
      await revertGoalContributions(tx, [existing]);
    }

    await recordAuditLog(tx, {
      entityType: "transaction",
      entityId: id,
      action: options?.auditAction ?? "delete",
      before: {
        type: existing.type,
        merchant: existing.merchant,
        amount: existing.amount,
        transactionDate: existing.transactionDate,
        category: existing.category,
        walletId: existing.walletId,
        transferGroupId: existing.transferGroupId,
      },
      after: options?.auditSource ? { source: options.auditSource } : null,
    });
  });

  return { ok: true, id };
}
