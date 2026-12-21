import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { and, eq, like } from "drizzle-orm";
import type { AppDb } from "../db";
import { auditLogs, goals, installments, transactions, wallets } from "../db/schema";
import { computeWalletBalance } from "../lib/cashLedger";
import { ccCycleForDate, jakartaToday } from "../lib/dates";
import { createMcpServer } from "../mcp/server";
import { setupTestContext } from "./testHelper";

const READ_TOOLS = [
  "get_budget_summary",
  "get_financial_overview",
  "get_net_worth_summary",
  "get_transaction",
  "list_audit_logs",
  "list_categories",
  "list_debts_and_installments",
  "list_goals",
  "list_recurring_bills",
  "list_transactions",
  "list_wallets",
];
const WRITE_TOOLS = [
  "contribute_goal",
  "create_debt",
  "create_recurring_bill",
  "delete_transaction",
  "pay_recurring_bill",
  "record_transaction",
  "record_transactions_batch",
  "settle_debt",
  "transfer_funds",
  "update_recurring_bill",
  "update_transaction",
];

async function connect(db: AppDb, readOnly = false) {
  const server = createMcpServer(db, { readOnly });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

// biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary tool JSON
type ToolCall = { isError: boolean; text: string; data: any };

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolCall> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text: string }>;
  const text = content[0]?.text ?? "";
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { isError: Boolean(result.isError), text, data };
}

async function walletByKey(db: AppDb, key: string) {
  const [w] = await db.select().from(wallets).where(eq(wallets.key, key)).limit(1);
  if (!w) throw new Error(`wallet ${key} missing`);
  return w;
}

async function fund(db: AppDb, key: string, amount: number) {
  await db.update(wallets).set({ openingBalance: amount }).where(eq(wallets.key, key));
  return walletByKey(db, key);
}

describe("MCP server: contract", () => {
  it("lists read tools only in read-only mode and all tools otherwise", async () => {
    const ctx = await setupTestContext();
    try {
      const ro = await connect(ctx.db, true);
      const roNames = (await ro.client.listTools()).tools.map((t) => t.name).sort();
      expect(roNames).toEqual(READ_TOOLS);
      const blocked = await ro.client
        .callTool({ name: "record_transaction", arguments: {} })
        .then((r) => Boolean(r.isError))
        .catch(() => true);
      expect(blocked).toBe(true);
      await ro.close();

      const rw = await connect(ctx.db, false);
      const tools = (await rw.client.listTools()).tools;
      expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
      for (const tool of tools) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.description?.length ?? 0).toBeGreaterThan(20);
      }
      const record = tools.find((t) => t.name === "record_transaction")!;
      expect(record.inputSchema.required).toContain("idempotencyKey");
      expect(record.annotations?.readOnlyHint).toBe(false);
      // Nothing administrative or bulk is exposed; delete_transaction is explicitly marked destructive.
      for (const name of tools.map((t) => t.name)) {
        expect(name).not.toMatch(/reset|import|pin|auth|setting/);
      }
      const delTool = tools.find((t) => t.name === "delete_transaction")!;
      expect(delTool.annotations?.destructiveHint).toBe(true);
      await rw.close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("serves wallet, category and settings resources without secrets", async () => {
    const ctx = await setupTestContext();
    try {
      const { client, close } = await connect(ctx.db, true);
      const uris = (await client.listResources()).resources.map((r) => r.uri).sort();
      expect(uris).toEqual(["finance://categories", "finance://settings", "finance://wallets"]);

      const settings = await client.readResource({ uri: "finance://settings" });
      const settingsText = (settings.contents[0] as { text: string }).text;
      expect(settingsText).not.toContain("pinHash");
      expect(settingsText).not.toContain("sessionVersion");
      expect(JSON.parse(settingsText).gajianStartDay).toBeGreaterThan(0);

      const walletsRes = await client.readResource({ uri: "finance://wallets" });
      const list = JSON.parse((walletsRes.contents[0] as { text: string }).text);
      const cc = list.find((w: { type: string }) => w.type === "credit_card");
      expect(cc.availableLimit).toBe(20_000_000);
      expect(list[0]).not.toHaveProperty("accountNumber");
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("answers every read tool", async () => {
    const ctx = await setupTestContext();
    try {
      const { client, close } = await connect(ctx.db, true);
      for (const name of READ_TOOLS) {
        const res = await call(client, name);
        expect(res.isError).toBe(false);
        expect(res.data).not.toBeNull();
      }
      const overview = await call(client, "get_financial_overview", { cycle: "gajian" });
      expect(overview.data.metrics).toHaveProperty("safeToSpend");
      expect(overview.data).not.toHaveProperty("transactions");
      await close();
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("MCP server: write tools", () => {
  it("records a transaction as source 'mcp' with an audit row, once per idempotency key", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 1_000_000);
      const { client, close } = await connect(ctx.db);
      const args = {
        idempotencyKey: "tx-key-0001",
        type: "expense",
        merchant: "Warteg",
        amount: 25_000,
        category: "Makanan & Belanja Dapur",
        walletId: bca.id,
      };

      const first = await call(client, "record_transaction", args);
      expect(first.isError).toBe(false);
      expect(first.data.duplicate).toBe(false);

      const retry = await call(client, "record_transaction", args);
      expect(retry.data).toEqual({ ok: true, id: first.data.id, duplicate: true });

      const rows = await ctx.db
        .select()
        .from(transactions)
        .where(eq(transactions.sourceRef, "mcp:tx:tx-key-0001"));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.source).toBe("mcp");
      expect(rows[0]!.transactionDate).toBe(jakartaToday());
      expect(await computeWalletBalance(ctx.db, bca.id, bca.openingBalance)).toBe(975_000);

      const audits = await ctx.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, "mcp_record_transaction"));
      expect(audits).toHaveLength(1);
      expect(JSON.parse(audits[0]!.afterJson!)).toMatchObject({ source: "mcp", idempotencyKey: "tx-key-0001" });
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("returns a readable error with a hint for an unknown category", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await walletByKey(ctx.db, "bca");
      const { client, close } = await connect(ctx.db);
      const res = await call(client, "record_transaction", {
        idempotencyKey: "tx-key-bad-cat",
        type: "expense",
        merchant: "X",
        amount: 1000,
        category: "Kategori Ngarang",
        walletId: bca.id,
      });
      expect(res.isError).toBe(true);
      expect(res.text).toContain("Kategori tidak ditemukan");
      expect(res.text).toContain("list_categories");
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("transfers once per key and blocks overdraft by default", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 500_000);
      const gopay = await walletByKey(ctx.db, "gopay");
      const { client, close } = await connect(ctx.db);
      const args = {
        idempotencyKey: "transfer-0001",
        fromWalletId: bca.id,
        toWalletId: gopay.id,
        amount: 200_000,
        adminFee: 1_000,
      };
      const first = await call(client, "transfer_funds", args);
      expect(first.isError).toBe(false);
      expect(first.data.feeTransactionId).not.toBeNull();
      const retry = await call(client, "transfer_funds", args);
      expect(retry.data).toMatchObject({
        transferId: first.data.transferId,
        feeTransactionId: first.data.feeTransactionId,
        duplicate: true,
      });
      expect(await computeWalletBalance(ctx.db, bca.id, bca.openingBalance)).toBe(299_000);

      const overdraft = await call(client, "transfer_funds", {
        ...args,
        idempotencyKey: "transfer-0002",
        amount: 1_000_000,
      });
      expect(overdraft.isError).toBe(true);
      expect(overdraft.text).toContain("tidak mencukupi");
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("lets only the transfers that fit through when called in parallel", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 100_000);
      const gopay = await walletByKey(ctx.db, "gopay");
      const { client, close } = await connect(ctx.db);
      const results = await Promise.all(
        [1, 2, 3, 4].map((n) =>
          call(client, "transfer_funds", {
            idempotencyKey: `parallel-${n}-xx`,
            fromWalletId: bca.id,
            toWalletId: gopay.id,
            amount: 40_000,
          }),
        ),
      );
      expect(results.filter((r) => !r.isError)).toHaveLength(2);
      expect(await computeWalletBalance(ctx.db, bca.id, bca.openingBalance)).toBe(20_000);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("contributes to a goal once per key, for both earmark and transfer goals", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 1_000_000);
      const btpn = await walletByKey(ctx.db, "btpn");
      const [earmarkGoal] = await ctx.db
        .insert(goals)
        .values({ name: "Liburan", targetAmount: 5_000_000 })
        .returning();
      const [transferGoal] = await ctx.db
        .insert(goals)
        .values({ name: "Dana Darurat", targetAmount: 5_000_000, walletId: btpn.id })
        .returning();
      const { client, close } = await connect(ctx.db);

      for (const goal of [earmarkGoal!, transferGoal!]) {
        const args = {
          idempotencyKey: `goal-key-${goal.id}`,
          goalId: goal.id,
          walletId: bca.id,
          amount: 100_000,
        };
        const first = await call(client, "contribute_goal", args);
        expect(first.isError).toBe(false);
        expect(first.data.goalCurrentAmount).toBe(100_000);
        const retry = await call(client, "contribute_goal", args);
        expect(retry.data.duplicate).toBe(true);
        expect(retry.data.goalCurrentAmount).toBe(100_000);
      }

      const goalTx = await ctx.db
        .select()
        .from(transactions)
        .where(like(transactions.sourceRef, `goal:${transferGoal!.id}:mcp:%`));
      expect(goalTx).toHaveLength(1);
      expect(goalTx[0]!.source).toBe("mcp");
      // The transfer goal moved cash; the earmark did not.
      expect(await computeWalletBalance(ctx.db, bca.id, bca.openingBalance)).toBe(900_000);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("settles a credit-card cycle once per key", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 5_000_000);
      const cc = await walletByKey(ctx.db, "cc-jenius");
      const { client, close } = await connect(ctx.db);
      const spend = await call(client, "record_transaction", {
        idempotencyKey: "cc-spend-01",
        type: "expense",
        merchant: "Toko Online",
        amount: 300_000,
        category: "Belanja Pribadi & Hobi",
        walletId: cc.id,
      });
      expect(spend.isError).toBe(false);

      const cycleKey = ccCycleForDate(jakartaToday(), cc.cutoffDay ?? 20);
      const args = {
        idempotencyKey: "settle-cc-01",
        fromWalletId: bca.id,
        ccWalletId: cc.id,
        ccCycleKey: cycleKey,
      };
      const first = await call(client, "settle_debt", args);
      expect(first.isError).toBe(false);
      expect(first.data.totalAmount).toBe(300_000);
      const retry = await call(client, "settle_debt", args);
      expect(retry.data).toMatchObject({
        duplicate: true,
        settlementTransactionId: first.data.settlementTransactionId,
      });

      const again = await call(client, "settle_debt", { ...args, idempotencyKey: "settle-cc-02" });
      expect(again.isError).toBe(true);
      expect(again.text).toContain("sudah lunas");

      const settlements = await ctx.db
        .select()
        .from(transactions)
        .where(and(eq(transactions.type, "settlement"), eq(transactions.source, "mcp")));
      expect(settlements).toHaveLength(1);
      expect(await computeWalletBalance(ctx.db, bca.id, bca.openingBalance)).toBe(4_700_000);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("pays a recurring bill once per period", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 1_000_000);
      const created = await ctx.app.request("/api/recurring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchant: "Internet Rumah",
          amount: 350_000,
          category: "Internet & Komunikasi",
          walletId: bca.id,
          dueDay: 5,
        }),
      });
      expect(created.status).toBe(201);
      const { rule } = await created.json();
      const { client, close } = await connect(ctx.db);

      const first = await call(client, "pay_recurring_bill", { ruleId: rule.id });
      expect(first.data.alreadyPaid).toBe(false);
      const retry = await call(client, "pay_recurring_bill", { ruleId: rule.id });
      expect(retry.data).toMatchObject({ alreadyPaid: true, transactionId: first.data.transactionId });

      const bills = await call(client, "list_recurring_bills");
      expect(bills.data.bills[0].paidThisPeriod).toBe(true);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("refuses partial payment of an installment", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 10_000_000);
      const res = await ctx.app.request("/api/debts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Pinjaman Teman",
          lender: "Budi",
          kind: "loan",
          initialBalance: 3_000_000,
          installmentAmount: 1_000_000,
          installmentCount: 3,
          firstDueDate: jakartaToday(),
          paymentMethod: "Transfer BCA",
        }),
      });
      expect(res.status).toBe(201);
      const [inst] = await ctx.db.select().from(installments).limit(1);
      const { client, close } = await connect(ctx.db);
      const partial = await call(client, "settle_debt", {
        idempotencyKey: "settle-inst-01",
        fromWalletId: bca.id,
        installmentIds: [inst!.id],
        customAmount: 10_000,
      });
      expect(partial.isError).toBe(true);
      const full = await call(client, "settle_debt", {
        idempotencyKey: "settle-inst-02",
        fromWalletId: bca.id,
        installmentIds: [inst!.id],
      });
      expect(full.isError).toBe(false);
      expect(full.data.settledCount).toBe(1);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("gets, partially updates, and deletes a transaction with audit logs", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 5_000_000);
      const { client, close } = await connect(ctx.db);
      const today = jakartaToday();

      const rec = await call(client, "record_transaction", {
        idempotencyKey: "tx-crud-01",
        type: "expense",
        merchant: "Famous Amos",
        amount: 120_000,
        category: "Makanan & Minuman",
        walletId: bca.id,
        transactionDate: today,
        note: "Estimasi kurs",
      });
      expect(rec.isError).toBe(false);
      const txId = rec.data.id as number;

      const got = await call(client, "get_transaction", { id: txId });
      expect(got.isError).toBe(false);
      expect(got.data.merchant).toBe("Famous Amos");
      expect(got.data.amount).toBe(120_000);

      const upd = await call(client, "update_transaction", {
        id: txId,
        amount: 131_842,
        note: "Koreksi invoice",
      });
      expect(upd.isError).toBe(false);
      expect(upd.data.ok).toBe(true);

      const gotAfter = await call(client, "get_transaction", { id: txId });
      expect(gotAfter.data.amount).toBe(131_842);
      expect(gotAfter.data.note).toBe("Koreksi invoice");
      expect(gotAfter.data.merchant).toBe("Famous Amos");

      const del = await call(client, "delete_transaction", { id: txId });
      expect(del.isError).toBe(false);
      expect(del.data.ok).toBe(true);

      const missing = await call(client, "get_transaction", { id: txId });
      expect(missing.isError).toBe(true);

      const logs = await ctx.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityType, "transaction"), eq(auditLogs.entityId, txId)));
      expect(logs.map((l) => l.action)).toEqual([
        "mcp_record_transaction",
        "mcp_update_transaction",
        "mcp_delete_transaction",
      ]);
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("creates a debt account with installment schedule", async () => {
    const ctx = await setupTestContext();
    try {
      const { client, close } = await connect(ctx.db);
      const res = await call(client, "create_debt", {
        name: "LOAN0030 Trip Malaysia",
        lender: "Bank Mandiri",
        kind: "loan",
        direction: "payable",
        initialBalance: 6_000_000,
        installmentCount: 3,
        installmentAmount: 2_000_000,
        firstDueDate: "2026-06-01",
        paymentMethod: "Auto-debit",
      });
      expect(res.isError).toBe(false);
      expect(res.data.ok).toBe(true);
      expect(res.data.installmentCount).toBe(3);

      const debts = await call(client, "list_debts_and_installments", { includeClosed: false });
      expect(debts.isError).toBe(false);
      const created = debts.data.accounts.find(
        (a: { id: number }) => a.id === res.data.accountId,
      );
      expect(created?.name).toBe("LOAN0030 Trip Malaysia");
      await close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("supports postingDate CC cycle, FX fields, duplicate warning, batch, recurring CRUD, and audit logs", async () => {
    const ctx = await setupTestContext();
    try {
      const bca = await fund(ctx.db, "bca", 10_000_000);
      const cc = await walletByKey(ctx.db, "cc_mandiri");
      const { client, close } = await connect(ctx.db);

      const ccTx = await call(client, "record_transaction", {
        idempotencyKey: "tx-fx-post-01",
        type: "expense",
        merchant: "Google One",
        amount: 43_000,
        originalAmount: 12.0,
        currency: "MYR",
        exchangeRate: 3583.33,
        category: "Tagihan & Langganan",
        walletId: cc.id,
        transactionDate: "2026-11-18",
        postingDate: "2026-11-22",
      });
      expect(ccTx.isError).toBe(false);
      const gotCc = await call(client, "get_transaction", { id: ccTx.data.id });
      expect(gotCc.data.postingDate).toBe("2026-11-22");
      expect(gotCc.data.currency).toBe("MYR");
      expect(gotCc.data.ccCycleKey).toBe(ccCycleForDate("2026-11-22", cc.cutoffDay ?? 20));

      const dupWarn = await call(client, "record_transaction", {
        idempotencyKey: "tx-fx-post-02",
        type: "expense",
        merchant: "Google One",
        amount: 43_000,
        category: "Tagihan & Langganan",
        walletId: cc.id,
        transactionDate: "2026-11-18",
      });
      expect(dupWarn.isError).toBe(false);
      expect(dupWarn.data.duplicateWarning).toBe(true);

      const batch = await call(client, "record_transactions_batch", {
        items: [
          {
            idempotencyKey: "batch-item-01",
            type: "expense",
            merchant: "Padini",
            amount: 250_000,
            category: "Belanja",
            walletId: bca.id,
            transactionDate: "2026-11-19",
          },
          {
            idempotencyKey: "batch-item-02",
            type: "expense",
            merchant: "Grab",
            amount: 35_000,
            category: "Transportasi",
            walletId: bca.id,
            transactionDate: "2026-11-19",
          },
        ],
      });
      expect(batch.isError).toBe(false);
      expect(batch.data.succeeded).toBe(2);

      const recBill = await call(client, "create_recurring_bill", {
        merchant: "IndiHome",
        amount: 350_000,
        category: "Tagihan & Langganan",
        walletId: bca.id,
        dueDay: 15,
      });
      expect(recBill.isError).toBe(false);
      const updBill = await call(client, "update_recurring_bill", {
        id: recBill.data.rule.id,
        amount: 375_000,
      });
      expect(updBill.isError).toBe(false);
      expect(updBill.data.rule.amount).toBe(375_000);

      const audit = await call(client, "list_audit_logs", { limit: 10 });
      expect(audit.isError).toBe(false);
      expect(audit.data.items.length).toBeGreaterThan(0);

      await close();
    } finally {
      await ctx.cleanup();
    }
  });
});
