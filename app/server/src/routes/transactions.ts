import { and, desc, eq, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import {
  convertSplitPaySchema,
  createTxSchema,
  transferSchema,
  updateTxSchema,
} from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { transactions, wallets } from "../db/schema";
import {
  convertTransactionToInstallment,
  createTransferWithOptionalFee,
} from "../lib/ledger";
import {
  createTransaction,
  deleteTransaction,
  listTransactions,
  listTransactionsQuerySchema,
  updateTransaction,
} from "../lib/transactionService";

export function createTransactionRoutes(db: AppDb) {
  const router = new Hono();

  router.get("/", async (c) => {
    const parsed = listTransactionsQuerySchema.safeParse({
      start: c.req.query("start") || undefined,
      end: c.req.query("end") || undefined,
      walletId: c.req.query("walletId") || undefined,
      type: c.req.query("type") || undefined,
      category: c.req.query("category") || undefined,
      search: c.req.query("search") || undefined,
      limit: c.req.query("limit") || undefined,
      cursorDate: c.req.query("cursorDate") || undefined,
      cursorId: c.req.query("cursorId") || undefined,
    });
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Filter transaksi tidak valid." },
        400,
      );
    }

    return c.json(await listTransactions(db, parsed.data));
  });

  router.get("/quick-presets", async (c) => {
    const q = c.req.query("q")?.trim().toLowerCase();
    const [txRows, transferRows, walletRows] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(
          and(
            or(eq(transactions.type, "expense"), eq(transactions.type, "income")),
            ne(transactions.source, "system"),
          ),
        )
        .orderBy(desc(transactions.transactionDate), desc(transactions.id))
        .limit(300),
      db
        .select()
        .from(transactions)
        .where(and(eq(transactions.type, "transfer"), ne(transactions.source, "system")))
        .orderBy(desc(transactions.transactionDate), desc(transactions.id))
        .limit(100),
      db.select().from(wallets).where(eq(wallets.isActive, true)),
    ]);

    const walletMap = new Map(walletRows.map((w) => [w.id, w]));

    const merchantMap = new Map<
      string,
      {
        merchant: string;
        category: string;
        walletId: number;
        type: "expense" | "income";
        amount: number;
        count: number;
      }
    >();

    for (const tx of txRows) {
      if (tx.source === "system" || !walletMap.has(tx.walletId)) continue;
      const norm = tx.merchant.trim().toLowerCase();
      if (!norm) continue;
      const existing = merchantMap.get(norm);
      if (existing) {
        existing.count += 1;
      } else {
        merchantMap.set(norm, {
          merchant: tx.merchant.trim(),
          category: tx.category,
          walletId: tx.walletId,
          type: tx.type as "expense" | "income",
          amount: tx.amount,
          count: 1,
        });
      }
    }

    const sortedMerchants = Array.from(merchantMap.values()).sort((a, b) => b.count - a.count);

    // A merchant becomes a template only after MIN_TEMPLATE_USES transactions;
    // expense and income each get their own top-6 so one type cannot crowd out the other.
    const MIN_TEMPLATE_USES = 5;
    const TEMPLATES_PER_TYPE = 6;
    const frequent = sortedMerchants.filter((m) => m.count >= MIN_TEMPLATE_USES);
    const frequentTemplates = [
      ...frequent.filter((m) => m.type === "expense").slice(0, TEMPLATES_PER_TYPE),
      ...frequent.filter((m) => m.type === "income").slice(0, TEMPLATES_PER_TYPE),
    ].map((m) => ({
      merchant: m.merchant,
      type: m.type,
      category: m.category,
      walletId: m.walletId,
      walletName: walletMap.get(m.walletId)?.name ?? "Dompet",
      suggestedAmount: m.amount,
      count: m.count,
    }));

    let merchantSuggestions = sortedMerchants.map((m) => ({
      merchant: m.merchant,
      category: m.category,
      walletId: m.walletId,
      type: m.type,
      lastUsedAmount: m.amount,
    }));
    if (q) {
      merchantSuggestions = merchantSuggestions.filter((m) => m.merchant.toLowerCase().includes(q));
    }

    const routeMap = new Map<
      string,
      {
        fromWalletId: number;
        toWalletId: number;
        count: number;
      }
    >();

    for (const t of transferRows) {
      if (t.source === "system" || !t.toWalletId) continue;
      if (!walletMap.has(t.walletId) || !walletMap.has(t.toWalletId)) continue;
      const key = `${t.walletId}->${t.toWalletId}`;
      const ex = routeMap.get(key);
      if (ex) {
        ex.count += 1;
      } else {
        routeMap.set(key, {
          fromWalletId: t.walletId,
          toWalletId: t.toWalletId,
          count: 1,
        });
      }
    }

    const frequentTransferRoutes: Array<{
      fromWalletId: number;
      fromWalletName: string;
      toWalletId: number;
      toWalletName: string;
      adminFee: number;
      count: number;
    }> = [];

    for (const r of Array.from(routeMap.values()).sort((a, b) => b.count - a.count)) {
      const fromW = walletMap.get(r.fromWalletId);
      const toW = walletMap.get(r.toWalletId);
      if (fromW && toW) {
        frequentTransferRoutes.push({
          fromWalletId: r.fromWalletId,
          fromWalletName: fromW.name,
          toWalletId: r.toWalletId,
          toWalletName: toW.name,
          adminFee: 0,
          count: r.count,
        });
      }
    }

    if (frequentTransferRoutes.length < 3) {
      const spendWallets = walletRows.filter((w) => w.type !== "credit_card" && w.isActive);
      if (spendWallets.length >= 2) {
        const primary = spendWallets.find((w) => w.type === "bank") ?? spendWallets[0]!;
        const others = spendWallets.filter((w) => w.id !== primary.id);
        for (const other of others) {
          if (frequentTransferRoutes.length >= 3) break;
          const exists = frequentTransferRoutes.some(
            (r) => r.fromWalletId === primary.id && r.toWalletId === other.id,
          );
          if (!exists) {
            frequentTransferRoutes.push({
              fromWalletId: primary.id,
              fromWalletName: primary.name,
              toWalletId: other.id,
              toWalletName: other.name,
              adminFee: other.type === "ewallet" ? 1000 : 0,
              count: 0,
            });
          }
        }
      }
    }

    return c.json({
      frequentTemplates,
      merchantSuggestions,
      frequentTransferRoutes: frequentTransferRoutes.slice(0, 4),
    });
  });

  router.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createTxSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data transaksi tidak valid." },
        400,
      );
    }

    const result = await createTransaction(db, parsed.data);
    if (result.duplicate) {
      return c.json({ ok: true, id: result.id, duplicate: true });
    }
    return c.json({ ok: true, id: result.id, duplicate: false }, 201);
  });

  router.post("/transfer", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = transferSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data transfer tidak valid." },
        400,
      );
    }

    const result = await createTransferWithOptionalFee(db, parsed.data);
    return c.json({ ok: true, ...result }, 201);
  });

  const handleUpdate = async (c: import("hono").Context) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0)
      return c.json({ error: "ID transaksi tidak valid." }, 400);

    const body = await c.req.json().catch(() => null);
    const parsed = updateTxSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data edit tidak valid." }, 400);
    }

    await updateTransaction(db, id, parsed.data);
    return c.json({ ok: true });
  };

  router.patch("/:id", handleUpdate);
  router.put("/:id", handleUpdate);

  router.delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0)
      return c.json({ error: "ID transaksi tidak valid." }, 400);

    await deleteTransaction(db, id);
    return c.json({ ok: true });
  });

  router.post("/:id/convert-to-installment", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0)
      return c.json({ error: "ID transaksi tidak valid." }, 400);

    const body = await c.req.json().catch(() => null);
    const parsed = convertSplitPaySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data Split Pay tidak valid." },
        400,
      );
    }

    const result = await convertTransactionToInstallment(db, {
      transactionId: id,
      ...parsed.data,
    });
    return c.json({ ok: true, ...result }, 201);
  });

  return router;
}
