import { and, desc, eq, gte, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { type createTxSchema, isoDateSchema, MAX_PG_INT } from "../../../shared/src/schemas";
import { TRANSACTION_TYPES, type TransactionSource } from "../../../shared/src/types";
import type { AppDb } from "../db";
import { categories, transactionSplits, transactions, wallets } from "../db/schema";
import { getCreditCardLimitStatus } from "./ccLimit";
import { ccCycleForDate, periodBounds } from "./dates";
import { DomainError, NotFoundError, ValidationError } from "./errors";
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
    const isUnbilledCc = Boolean(
      card &&
        cardUnbilledStartKey &&
        tx.type === "expense" &&
        !tx.isConvertedToInstallment &&
        tx.transactionDate >= cardUnbilledStartKey &&
        (!q.end || tx.transactionDate <= q.end),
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
  const settings = await getSettings(db);
  const cutoff = wallet.cutoffDay ?? settings.cardCutoffDay;
  const ccCycleKey =
    wallet.type === "credit_card" ? ccCycleForDate(input.transactionDate, cutoff) : null;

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
