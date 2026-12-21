import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isoDateSchema, MAX_PG_INT, yearMonthSchema } from "../../../shared/src/schemas";
import { CYCLE_MODES, TRANSACTION_TYPES } from "../../../shared/src/types";
import type { AppDb } from "../db";
import { auditLogs } from "../db/schema";
import { getBudgetSummary } from "../lib/budgetService";
import { getNetWorthSummary } from "../lib/catalogService";
import { buildDashboardData, buildDebtsData } from "../lib/dashboardQuery";
import { listGoals } from "../lib/goalService";
import { currentRecurringPeriod, listRecurringRules } from "../lib/recurringService";
import { getTransactionById, listTransactions } from "../lib/transactionService";
import { runTool } from "./errors";
import { categoriesView, walletsView } from "./views";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const idSchema = z.number().int().positive().max(MAX_PG_INT);

export function registerReadTools(server: McpServer, db: AppDb) {
  server.registerTool(
    "get_financial_overview",
    {
      title: "Ringkasan keuangan",
      description:
        "Ringkasan satu siklus: Safe-to-Spend, jatah harian, pemasukan/pengeluaran, surplus, tagihan kartu kredit billed/unbilled, cicilan terdekat, peringatan anggaran, dan total per kategori. Semua nominal dalam rupiah (integer).",
      inputSchema: {
        cycle: z
          .enum(CYCLE_MODES)
          .optional()
          .describe("'gajian' (default, siklus gaji) atau 'cc' (siklus kartu kredit)."),
        period: yearMonthSchema.optional().describe("Periode YYYY-MM; default periode berjalan."),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      runTool(async () => {
        const d = await buildDashboardData(db, { cycle: args.cycle, period: args.period });
        return {
          cycle: d.cycle,
          period: d.selectedPeriod,
          isCurrentPeriod: d.isCurrentPeriod,
          periodStart: d.periodStart,
          periodEnd: d.periodEnd,
          metrics: d.metrics,
          nextDueInstallment: d.nextDueInstallment,
          unpaidCcCycles: d.unpaidCcCycles,
          upcomingCcCycles: d.upcomingCcCycles ?? [],
          budgetAlerts: d.budgetAlerts,
          budgetBuckets: d.budgetBuckets ?? null,
          expenseByCategory: d.categoryTotals,
          incomeByCategory: d.incomeCategoryTotals,
          unpaidRecurringBills: (d.recurringBills ?? [])
            .filter((r) => r.isActive && !r.isPaidThisCycle)
            .map((r) => ({
              id: r.id,
              merchant: r.merchant,
              amount: r.amount,
              dueDate: r.dueDateThisCycle ?? null,
            })),
        };
      }),
  );

  server.registerTool(
    "list_transactions",
    {
      title: "Daftar transaksi",
      description:
        "Daftar transaksi terbaru lebih dulu, dengan filter opsional. Untuk halaman berikutnya kirim nextCursor (cursorDate + cursorId) dari hasil sebelumnya. Transfer dengan biaya admin tercatat dua baris (transfer + expense 'Biaya Bank'); linkedFeeTransaction menunjukkan biayanya.",
      inputSchema: {
        start: isoDateSchema.optional().describe("Tanggal awal YYYY-MM-DD (inklusif)."),
        end: isoDateSchema.optional().describe("Tanggal akhir YYYY-MM-DD (inklusif)."),
        walletId: idSchema.optional().describe("Hanya transaksi dari/ke dompet ini."),
        type: z.enum(TRANSACTION_TYPES).optional(),
        category: z.string().trim().min(1).max(60).optional().describe("Nama kategori persis."),
        search: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe("Cari di merchant, kategori, dan catatan."),
        limit: z.number().int().min(1).max(100).default(30),
        cursorDate: isoDateSchema.optional(),
        cursorId: idSchema.optional(),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      runTool(async () => {
        const result = await listTransactions(db, args);
        return {
          totalCount: result.totalCount,
          nextCursor: result.nextCursor,
          items: result.items.map((t) => ({
            id: t.id,
            type: t.type,
            transactionDate: t.transactionDate,
            postingDate: t.postingDate,
            merchant: t.merchant,
            amount: t.amount,
            originalAmount: t.originalAmount,
            currency: t.currency,
            exchangeRate: t.exchangeRate,
            category: t.category,
            walletId: t.walletId,
            walletName: t.walletName,
            toWalletId: t.toWalletId,
            toWalletName: t.toWalletName,
            note: t.note,
            source: t.source,
            splits: t.splits,
            linkedFeeTransaction: t.linkedFeeTransaction,
            isUnbilledCc: t.isUnbilledCc,
            isConvertedToInstallment: t.isConvertedToInstallment,
          })),
        };
      }),
  );

  server.registerTool(
    "get_transaction",
    {
      title: "Detail transaksi",
      description:
        "Mengambil detail lengkap satu transaksi berdasarkan id (termasuk nominal, tanggal, dompet, kategori, catatan, pecahan kategori/splits, biaya admin transfer terkait, dan siklus kartu kredit). Gunakan untuk verifikasi sebelum mengubah atau menghapus transaksi.",
      inputSchema: {
        id: idSchema.describe("id transaksi dari list_transactions."),
      },
      annotations: READ_ONLY,
    },
    (args) => runTool(() => getTransactionById(db, args.id)),
  );

  server.registerTool(
    "get_budget_summary",
    {
      title: "Ringkasan anggaran",
      description:
        "Anggaran per kategori (limit, terpakai, sisa, status) dan alokasi bucket 50/30/20 (needs/wants/savings) untuk satu periode gajian.",
      inputSchema: {
        period: yearMonthSchema.optional().describe("Periode gajian YYYY-MM; default periode berjalan."),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      runTool(async () => {
        const { availablePeriods: _unused, ...summary } = await getBudgetSummary(db, args.period);
        return summary;
      }),
  );

  server.registerTool(
    "list_debts_and_installments",
    {
      title: "Utang, piutang, dan cicilan",
      description:
        "Total utang/piutang, akun utang yang masih aktif, cicilan yang belum dibayar (id dipakai settle_debt), dan kartu kredit beserta siklus tagihan yang belum lunas (walletId + cycleKey dipakai settle_debt).",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      runTool(async () => {
        const d = await buildDebtsData(db);
        return {
          currentCcCycle: d.currentCcCycle,
          gajianCycle: d.gajianCycle,
          totals: d.totals,
          accounts: d.accounts
            .filter((a) => !a.closed)
            .map((a) => ({
              id: a.id,
              name: a.name,
              lender: a.lender,
              kind: a.kind,
              direction: a.direction,
              initialBalance: a.initialBalance,
              paidAmount: a.paidAmount,
              remainingBalance: a.remainingBalance,
              paidInstallments: a.paidInstallments,
              totalInstallments: a.totalInstallments,
              paymentDay: a.paymentDay,
            })),
          upcomingInstallments: d.installments
            .filter((i) => i.status === "upcoming" && !i.accountClosed)
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((i) => ({
              id: i.id,
              accountId: i.accountId,
              accountName: i.accountName,
              accountKind: i.accountKind,
              direction: i.direction,
              period: i.period,
              dueDate: i.dueDate,
              plannedAmount: i.plannedAmount,
            })),
          creditCards: d.cards.map((card) => ({
            walletId: card.walletId,
            walletName: card.walletName,
            creditLimit: card.creditLimit,
            limitUsed: card.limitUsed,
            currentCycleSpend: card.currentCycleSpend,
            unpaidCycles: card.cycleSummaries
              .filter((s) => !s.settled && s.remainingBill > 0)
              .map((s) => ({
                cycleKey: s.cycleKey,
                closingDate: s.closingDate,
                dueDate: s.dueDate,
                totalBill: s.totalBill,
                remainingBill: s.remainingBill,
              })),
          })),
        };
      }),
  );

  server.registerTool(
    "list_goals",
    {
      title: "Target tabungan",
      description:
        "Target tabungan dengan progres, sisa, dan saran setoran bulanan, plus ketahanan dana darurat (berapa bulan kebutuhan pokok tertutup).",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      runTool(async () => {
        const result = await listGoals(db);
        return {
          emergencyFund: result.emergencyFund,
          goals: result.goals.map(({ createdAt: _c, updatedAt: _u, ...g }) => g),
        };
      }),
  );

  server.registerTool(
    "list_recurring_bills",
    {
      title: "Tagihan rutin",
      description:
        "Tagihan rutin bulanan (id dipakai pay_recurring_bill) beserta status lunas untuk periode gajian berjalan.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      runTool(async () => {
        const [rules, currentPeriod] = await Promise.all([
          listRecurringRules(db),
          currentRecurringPeriod(db),
        ]);
        return {
          currentPeriod,
          bills: rules.map((r) => ({
            id: r.id,
            merchant: r.merchant,
            amount: r.amount,
            category: r.category,
            walletId: r.walletId,
            walletName: r.walletName,
            dueDay: r.dueDay,
            isActive: r.isActive,
            lastPaidPeriod: r.lastPaidPeriod,
            paidThisPeriod: r.lastPaidPeriod === currentPeriod,
          })),
        };
      }),
  );

  server.registerTool(
    "get_net_worth_summary",
    {
      title: "Kekayaan bersih",
      description:
        "Kekayaan bersih: kas likuid, investasi, aset tetap, liabilitas (utang + tagihan kartu kredit berjalan), rasio utang terhadap aset, dan tahap finansial.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => runTool(() => getNetWorthSummary(db)),
  );

  server.registerTool(
    "list_wallets",
    {
      title: "Daftar dompet",
      description:
        "Dompet aktif (id, nama, tipe, peran, saldo). Kartu kredit menyertakan limit dan sisa limit. Panggil ini untuk mendapatkan walletId sebelum mencatat transaksi.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => runTool(() => walletsView(db)),
  );

  server.registerTool(
    "list_categories",
    {
      title: "Daftar kategori",
      description:
        "Kategori aktif per tipe (expense/income) dengan bucket 50/30/20. Nama kategori dipakai persis di record_transaction.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => runTool(() => categoriesView(db)),
  );

  server.registerTool(
    "list_audit_logs",
    {
      title: "Riwayat perubahan (audit log)",
      description:
        "Menampilkan riwayat perubahan data (create, update, delete, maupun aksi dari MCP seperti mcp_update_transaction) terbaru lebih dulu, lengkap dengan snapshot before/after dan waktu perubahan.",
      inputSchema: {
        entityType: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .optional()
          .describe("Filter jenis entitas (mis. 'transaction', 'debt_account', 'recurring_rule')."),
        entityId: idSchema.optional().describe("Filter id entitas tertentu."),
        action: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .optional()
          .describe("Filter nama aksi (mis. 'update', 'delete', 'mcp_update_transaction')."),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      runTool(async () => {
        const filters: SQL[] = [];
        if (args.entityType) filters.push(eq(auditLogs.entityType, args.entityType));
        if (args.entityId) filters.push(eq(auditLogs.entityId, args.entityId));
        if (args.action) filters.push(eq(auditLogs.action, args.action));
        const whereClause = filters.length > 0 ? and(...filters) : undefined;
        const rows = await db
          .select()
          .from(auditLogs)
          .where(whereClause)
          .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
          .limit(args.limit);
        return {
          items: rows.map((r) => {
            let before: unknown = null;
            let after: unknown = null;
            try {
              if (r.beforeJson) before = JSON.parse(r.beforeJson);
            } catch {
              before = r.beforeJson;
            }
            try {
              if (r.afterJson) after = JSON.parse(r.afterJson);
            } catch {
              after = r.afterJson;
            }
            return {
              id: r.id,
              entityType: r.entityType,
              entityId: r.entityId,
              action: r.action,
              before,
              after,
              createdAt: r.createdAt.toISOString(),
            };
          }),
        };
      }),
  );
}
