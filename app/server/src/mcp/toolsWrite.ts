import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  customInstallmentScheduleItemSchema,
  isoDateSchema,
  MAX_PG_INT,
  splitItemSchema,
  yearMonthSchema,
} from "../../../shared/src/schemas";
import { DEBT_DIRECTIONS, DEBT_KINDS } from "../../../shared/src/types";
import type { AppDb } from "../db";
import { recordAuditLog } from "../lib/auditService";
import { createTransferWithOptionalFee } from "../lib/cashLedger";
import { jakartaToday } from "../lib/dates";
import { createDebtAccountWithSchedule, settleObligations } from "../lib/debtEngine";
import { ValidationError } from "../lib/errors";
import { contributeGoal } from "../lib/goalService";
import {
  createRecurringRule,
  payRecurringRule,
  updateRecurringRule,
} from "../lib/recurringService";
import {
  createTransaction,
  deleteTransaction,
  findPotentialDuplicateTransactions,
  updateTransaction,
} from "../lib/transactionService";
import { runTool, toToolError } from "./errors";
import { idempotencyKeySchema, mcpSourceRef } from "./idempotency";

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const DESTRUCTIVE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const CONFIRM =
  " Ini mengubah data keuangan: konfirmasikan detailnya ke pengguna sebelum memanggil.";

const idSchema = z.number().int().positive().max(MAX_PG_INT);
const amountSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_PG_INT)
  .describe("Nominal rupiah, bilangan bulat tanpa desimal (mis. 25000).");
const dateSchema = isoDateSchema
  .optional()
  .describe("Tanggal YYYY-MM-DD; default hari ini (Asia/Jakarta).");
const noteSchema = z.string().trim().max(300).optional();

const recordTransactionItemFields = {
  idempotencyKey: idempotencyKeySchema,
  type: z.enum(["expense", "income"]),
  merchant: z.string().trim().min(1).max(120).describe("Nama merchant/keterangan singkat."),
  amount: amountSchema,
  category: z.string().trim().min(1).max(60).describe("Nama kategori dari list_categories."),
  walletId: idSchema.describe("id dompet dari list_wallets."),
  transactionDate: dateSchema,
  postingDate: isoDateSchema
    .optional()
    .describe("Tanggal posting/settlement YYYY-MM-DD (untuk kartu kredit, siklus dihitung dari tanggal ini jika diisi)."),
  originalAmount: z
    .number()
    .positive()
    .optional()
    .describe("Nominal asli dalam mata uang asing (mis. 45.9 untuk MYR 45.90)."),
  currency: z
    .string()
    .trim()
    .min(1)
    .max(10)
    .toUpperCase()
    .optional()
    .describe("Kode mata uang asing (mis. 'MYR', 'USD', 'SGD')."),
  exchangeRate: z
    .number()
    .positive()
    .optional()
    .describe("Kurs konversi ke IDR per 1 unit mata uang asing."),
  note: noteSchema,
  splits: z.array(splitItemSchema).max(20).optional(),
};

async function recordSingleWithDuplicateCheck(
  db: AppDb,
  item: {
    idempotencyKey: string;
    type: "expense" | "income";
    merchant: string;
    amount: number;
    category: string;
    walletId: number;
    transactionDate?: string;
    postingDate?: string;
    originalAmount?: number;
    currency?: string;
    exchangeRate?: number;
    note?: string;
    splits?: Array<{ category: string; amount: number; note?: string | null }>;
  },
  allowDuplicate: boolean,
  auditToolName: string,
) {
  const txDate = item.transactionDate ?? jakartaToday();
  const sourceRef = mcpSourceRef.transaction(item.idempotencyKey);

  if (!allowDuplicate) {
    const matches = await findPotentialDuplicateTransactions(db, {
      type: item.type,
      merchant: item.merchant,
      amount: item.amount,
      transactionDate: txDate,
      sourceRef,
    });
    if (matches.length > 0) {
      return {
        ok: false as const,
        duplicateWarning: true as const,
        message:
          "Transaksi serupa sudah ada (merchant, nominal, dan tanggal sama). Konfirmasikan ke pengguna; jika memang bukan duplikat, panggil ulang dengan allowDuplicate: true.",
        existingMatches: matches,
      };
    }
  }

  const result = await createTransaction(db, {
    type: item.type,
    merchant: item.merchant,
    amount: item.amount,
    category: item.category,
    walletId: item.walletId,
    transactionDate: txDate,
    postingDate: item.postingDate,
    originalAmount: item.originalAmount,
    currency: item.currency,
    exchangeRate: item.exchangeRate,
    note: item.note,
    splits: item.splits,
    source: "mcp",
    sourceRef,
  });
  if (!result.duplicate) {
    await auditMcp(db, auditToolName, "transaction", result.id, {
      idempotencyKey: item.idempotencyKey,
      type: item.type,
      amount: item.amount,
      walletId: item.walletId,
      category: item.category,
      postingDate: item.postingDate ?? null,
      currency: item.currency ?? null,
    });
  }
  return { ok: true as const, id: result.id, duplicate: result.duplicate };
}

async function auditMcp(
  db: AppDb,
  tool: string,
  entityType: string,
  entityId: number | null,
  details: Record<string, unknown>,
) {
  await recordAuditLog(db, {
    entityType,
    entityId,
    action: `mcp_${tool}`,
    after: { source: "mcp", tool, ...details },
  });
}

export function registerWriteTools(server: McpServer, db: AppDb) {
  server.registerTool(
    "record_transaction",
    {
      title: "Catat pengeluaran/pemasukan",
      description: `Mencatat satu pengeluaran (expense) atau pemasukan (income). Pemasukan tidak bisa ke kartu kredit; pengeluaran kartu kredit dicek terhadap sisa limit. Gunakan 'splits' untuk membagi satu nominal ke beberapa kategori (total split harus sama dengan amount). Jika merchant, nominal, dan tanggal yang sama sudah ada, tool mengembalikan duplicateWarning kecuali allowDuplicate=true.${CONFIRM}`,
      inputSchema: {
        ...recordTransactionItemFields,
        allowDuplicate: z
          .boolean()
          .default(false)
          .describe("Set true untuk tetap mencatat meski ada transaksi dengan merchant, nominal, dan tanggal sama."),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(() =>
        recordSingleWithDuplicateCheck(db, args, args.allowDuplicate, "record_transaction"),
      ),
  );

  server.registerTool(
    "record_transactions_batch",
    {
      title: "Catat banyak transaksi sekaligus",
      description: `Mencatat hingga 50 transaksi pengeluaran/pemasukan sekaligus dengan idempotencyKey per item. Setiap item diproses berurutan; item yang gagal atau memicu duplicateWarning tidak membatalkan item lain.${CONFIRM}`,
      inputSchema: {
        items: z.array(z.object(recordTransactionItemFields)).min(1).max(50),
        allowDuplicate: z
          .boolean()
          .default(false)
          .describe("Set true untuk melewati peringatan duplikat (merchant, nominal, tanggal sama)."),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const results: Array<Record<string, unknown>> = [];
        let succeeded = 0;
        let duplicates = 0;
        let warnings = 0;
        let failed = 0;

        for (let i = 0; i < args.items.length; i += 1) {
          const item = args.items[i]!;
          try {
            const res = await recordSingleWithDuplicateCheck(
              db,
              item,
              args.allowDuplicate,
              "record_transactions_batch",
            );
            if ("duplicateWarning" in res && res.duplicateWarning) {
              warnings += 1;
            } else if (res.ok) {
              if (res.duplicate) duplicates += 1;
              else succeeded += 1;
            }
            results.push({ index: i, idempotencyKey: item.idempotencyKey, ...res });
          } catch (err) {
            failed += 1;
            const errRes = toToolError(err);
            const message =
              (errRes.content[0] as { text?: string } | undefined)?.text ?? "Gagal memproses item.";
            results.push({
              index: i,
              idempotencyKey: item.idempotencyKey,
              ok: false,
              error: message,
            });
          }
        }

        return {
          ok: failed === 0 && warnings === 0,
          total: args.items.length,
          succeeded,
          duplicates,
          warnings,
          failed,
          results,
        };
      }),
  );

  server.registerTool(
    "transfer_funds",
    {
      title: "Transfer antar dompet",
      description: `Memindahkan dana antar dompet bank/e-wallet/tunai (bukan kartu kredit). adminFee opsional dicatat sebagai pengeluaran 'Biaya Bank'. Secara default menolak jika saldo asal tidak cukup.${CONFIRM}`,
      inputSchema: {
        idempotencyKey: idempotencyKeySchema,
        fromWalletId: idSchema,
        toWalletId: idSchema,
        amount: amountSchema,
        adminFee: z.number().int().min(0).max(MAX_PG_INT).optional(),
        transactionDate: dateSchema,
        merchant: z.string().trim().max(120).optional().describe("Label; default 'Transfer ke <dompet>'."),
        note: noteSchema,
        preventOverdraft: z.boolean().default(true),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const result = await createTransferWithOptionalFee(db, {
          fromWalletId: args.fromWalletId,
          toWalletId: args.toWalletId,
          amount: args.amount,
          adminFee: args.adminFee,
          transactionDate: args.transactionDate ?? jakartaToday(),
          merchant: args.merchant,
          note: args.note,
          preventOverdraft: args.preventOverdraft,
          source: "mcp",
          sourceRef: mcpSourceRef.transfer(args.idempotencyKey),
        });
        if (!result.duplicate) {
          await auditMcp(db, "transfer_funds", "transaction", result.transferId, {
            idempotencyKey: args.idempotencyKey,
            fromWalletId: args.fromWalletId,
            toWalletId: args.toWalletId,
            amount: args.amount,
            adminFee: args.adminFee ?? 0,
          });
        }
        return {
          ok: true,
          transferId: result.transferId,
          feeTransactionId: result.feeTransactionId,
          duplicate: result.duplicate,
        };
      }),
  );

  server.registerTool(
    "pay_recurring_bill",
    {
      title: "Bayar tagihan rutin",
      description: `Membayar satu tagihan rutin untuk satu periode gajian. Sudah aman diulang: membayar periode yang sama dua kali mengembalikan alreadyPaid=true tanpa transaksi baru.${CONFIRM}`,
      inputSchema: {
        ruleId: idSchema.describe("id dari list_recurring_bills."),
        period: yearMonthSchema.optional().describe("Periode gajian YYYY-MM; default periode berjalan."),
        walletId: idSchema.optional().describe("Dompet pembayar; default dompet di aturan."),
        amount: amountSchema.optional().describe("Nominal jika berbeda dari aturan."),
        transactionDate: dateSchema,
        note: noteSchema,
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const result = await payRecurringRule(db, args.ruleId, {
          period: args.period,
          walletId: args.walletId,
          amount: args.amount,
          transactionDate: args.transactionDate,
          note: args.note,
        });
        if (!result.alreadyPaid) {
          await auditMcp(db, "pay_recurring_bill", "recurring_rule", args.ruleId, {
            period: result.period,
            transactionId: result.transactionId,
          });
        }
        return {
          ok: true,
          transactionId: result.transactionId,
          period: result.period,
          alreadyPaid: result.alreadyPaid,
          duplicate: result.alreadyPaid,
        };
      }),
  );

  server.registerTool(
    "contribute_goal",
    {
      title: "Setor ke target tabungan",
      description: `Menambah progres target tabungan dari dompet sumber. Jika target punya dompet tujuan lain, dicatat sebagai transfer; jika tidak, hanya disisihkan (saldo tidak berpindah). Secara default menolak jika saldo sumber tidak cukup.${CONFIRM}`,
      inputSchema: {
        idempotencyKey: idempotencyKeySchema,
        goalId: idSchema.describe("id dari list_goals."),
        walletId: idSchema.describe("Dompet sumber (bukan kartu kredit)."),
        amount: amountSchema,
        date: dateSchema,
        note: noteSchema,
        preventOverdraft: z.boolean().default(true),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const result = await contributeGoal(db, args.goalId, {
          walletId: args.walletId,
          amount: args.amount,
          date: args.date,
          note: args.note,
          preventOverdraft: args.preventOverdraft,
          source: "mcp",
          sourceRef: mcpSourceRef.goal(args.goalId, args.idempotencyKey),
        });
        if (!result.duplicate) {
          await auditMcp(db, "contribute_goal", "goal", args.goalId, {
            idempotencyKey: args.idempotencyKey,
            walletId: args.walletId,
            amount: args.amount,
            transactionId: result.transactionId,
          });
        }
        return {
          ok: true,
          transactionId: result.transactionId,
          goalCurrentAmount: result.goal?.currentAmount ?? null,
          duplicate: result.duplicate,
        };
      }),
  );

  server.registerTool(
    "settle_debt",
    {
      title: "Bayar cicilan / tagihan kartu kredit",
      description: `Membayar cicilan utang (installmentIds) dan/atau tagihan kartu kredit satu siklus (ccWalletId + ccCycleKey) dari dompet kas/bank. Ambil id dari list_debts_and_installments. Cicilan harus dibayar penuh; tagihan kartu kredit boleh sebagian lewat customAmount. Secara default menolak jika saldo tidak cukup.${CONFIRM}`,
      inputSchema: {
        idempotencyKey: idempotencyKeySchema,
        fromWalletId: idSchema.describe("Dompet pembayar (bukan kartu kredit)."),
        installmentIds: z.array(idSchema).max(50).optional(),
        ccWalletId: idSchema.optional(),
        ccCycleKey: yearMonthSchema.optional().describe("Siklus tagihan kartu kredit YYYY-MM."),
        customAmount: amountSchema.optional(),
        paymentDate: dateSchema,
        note: noteSchema,
        preventOverdraft: z.boolean().default(true),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        if (args.ccCycleKey && !args.ccWalletId) {
          throw new ValidationError("ccWalletId wajib diisi bersama ccCycleKey.");
        }
        const result = await settleObligations(db, {
          installmentIds: args.installmentIds,
          ccWalletId: args.ccWalletId,
          ccCycleKey: args.ccCycleKey,
          fromWalletId: args.fromWalletId,
          paymentDate: args.paymentDate ?? jakartaToday(),
          customAmount: args.customAmount,
          note: args.note,
          preventOverdraft: args.preventOverdraft,
          recordSettlementTx: true,
          source: "mcp",
          sourceRef: mcpSourceRef.settlement(args.idempotencyKey),
        });
        if (!result.duplicate) {
          await auditMcp(db, "settle_debt", "transaction", result.settlementTransactionId, {
            idempotencyKey: args.idempotencyKey,
            fromWalletId: args.fromWalletId,
            installmentIds: args.installmentIds ?? [],
            ccWalletId: args.ccWalletId ?? null,
            ccCycleKey: args.ccCycleKey ?? null,
            totalAmount: result.totalAmount,
          });
        }
        return { ok: true, ...result };
      }),
  );

  server.registerTool(
    "update_transaction",
    {
      title: "Ubah transaksi",
      description: `Mengubah sebagian field transaksi yang sudah ada berdasarkan id (tanggal, nominal, merchant, kategori, catatan, dompet, atau pecahan kategori). Untuk transaksi kartu kredit, batas limit dan siklus tagihan dihitung ulang otomatis. Panggil get_transaction terlebih dahulu untuk memverifikasi nilai sebelum edit.${CONFIRM}`,
      inputSchema: {
        id: idSchema.describe("id transaksi yang akan diubah."),
        type: z.enum(["expense", "income", "transfer"]).optional(),
        merchant: z.string().trim().min(1).max(120).optional().describe("Nama merchant/keterangan baru."),
        amount: amountSchema.optional(),
        transactionDate: isoDateSchema.optional().describe("Tanggal baru YYYY-MM-DD."),
        postingDate: isoDateSchema.nullable().optional().describe("Tanggal posting baru YYYY-MM-DD (atau null untuk hapus)."),
        originalAmount: z.number().positive().nullable().optional().describe("Nominal asli mata uang asing (atau null)."),
        currency: z.string().trim().min(1).max(10).toUpperCase().nullable().optional().describe("Kode mata uang asing (atau null)."),
        exchangeRate: z.number().positive().nullable().optional().describe("Kurs ke IDR (atau null)."),
        category: z.string().trim().min(1).max(60).optional().describe("Nama kategori dari list_categories."),
        walletId: idSchema.optional().describe("id dompet baru (atau dompet asal untuk transfer)."),
        toWalletId: idSchema.optional().describe("id dompet tujuan baru (khusus transfer)."),
        adminFee: z.number().int().min(0).max(MAX_PG_INT).optional().describe("Biaya admin baru (khusus transfer)."),
        note: z.string().trim().max(300).nullable().optional().describe("Catatan baru; isi null untuk menghapus catatan."),
        splits: z.array(splitItemSchema).max(20).optional().describe("Daftar pecahan kategori baru; total harus sama dengan nominal."),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(() =>
        updateTransaction(
          db,
          args.id,
          {
            type: args.type,
            merchant: args.merchant,
            amount: args.amount,
            transactionDate: args.transactionDate,
            postingDate: args.postingDate,
            originalAmount: args.originalAmount,
            currency: args.currency,
            exchangeRate: args.exchangeRate,
            category: args.category,
            walletId: args.walletId,
            toWalletId: args.toWalletId,
            adminFee: args.adminFee,
            note: args.note,
            splits: args.splits,
          },
          { auditAction: "mcp_update_transaction", auditSource: "mcp" },
        ),
      ),
  );

  server.registerTool(
    "delete_transaction",
    {
      title: "Hapus transaksi",
      description: `Menghapus satu transaksi berdasarkan id. Dampak terkait (seperti status cicilan, progres target tabungan, periode terakhir tagihan rutin, dan biaya admin transfer) ikut dibatalkan dan snapshot sebelum hapus dicatat di audit log. Panggil get_transaction terlebih dahulu untuk memverifikasi transaksi yang akan dihapus.${CONFIRM}`,
      inputSchema: {
        id: idSchema.describe("id transaksi yang akan dihapus."),
      },
      annotations: DESTRUCTIVE,
    },
    (args) =>
      runTool(() =>
        deleteTransaction(db, args.id, {
          auditAction: "mcp_delete_transaction",
          auditSource: "mcp",
        }),
      ),
  );

  server.registerTool(
    "create_debt",
    {
      title: "Buat utang / piutang baru",
      description: `Membuat akun utang atau piutang baru beserta jadwal cicilannya (mis. pinjaman, cicilan kartu kredit, atau piutang). Gunakan customSchedule jika nominal atau tanggal jatuh tempo tiap bulan berbeda; jika tidak diisi, jadwal dibuat otomatis per bulan mulai dari firstDueDate.${CONFIRM}`,
      inputSchema: {
        name: z.string().trim().min(1).max(120).describe("Nama utang/piutang (mis. LOAN0030 Trip Malaysia)."),
        lender: z.string().trim().min(1).max(120).describe("Nama pemberi pinjaman atau peminjam."),
        kind: z.enum(DEBT_KINDS).describe("'loan', 'card_installment', 'payroll', atau 'receivable'."),
        direction: z.enum(DEBT_DIRECTIONS).default("payable").describe("'payable' (utang) atau 'receivable' (piutang)."),
        initialBalance: amountSchema.describe("Total pokok/saldo awal utang dalam rupiah."),
        installmentCount: z.number().int().min(1).max(120).describe("Jumlah cicilan."),
        installmentAmount: amountSchema.describe("Nominal per cicilan dalam rupiah."),
        principalAmount: z.number().int().min(0).max(MAX_PG_INT).optional(),
        interestAmount: z.number().int().min(0).max(MAX_PG_INT).optional(),
        firstDueDate: isoDateSchema.describe("Tanggal jatuh tempo cicilan pertama YYYY-MM-DD."),
        paymentMethod: z.string().trim().min(1).max(60).describe("Metode pembayaran (mis. Auto-debit, Transfer)."),
        walletId: idSchema.nullable().optional().describe("id dompet terkait (opsional, untuk card_installment memakai dompet kartu kredit)."),
        disburseWalletId: idSchema.nullable().optional().describe("id dompet pencairan dana (bukan kartu kredit)."),
        recordDisbursement: z.boolean().default(false).describe("True untuk mencatat transaksi pencairan dana ke disburseWalletId."),
        interestRateBps: z.number().int().min(0).max(10000).optional(),
        customSchedule: z.array(customInstallmentScheduleItemSchema).optional().describe("Jadwal cicilan custom jika nominal/tanggal tiap cicilan berbeda."),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const result = await createDebtAccountWithSchedule(db, args);
        await auditMcp(db, "create_debt", "debt_account", result.accountId, {
          name: args.name,
          lender: args.lender,
          kind: args.kind,
          direction: args.direction,
          initialBalance: args.initialBalance,
          installmentCount: result.installmentCount,
        });
        return { ok: true, ...result };
      }),
  );

  server.registerTool(
    "create_recurring_bill",
    {
      title: "Buat tagihan rutin baru",
      description: `Menambahkan aturan tagihan rutin bulanan (mis. listrik, internet, langganan).${CONFIRM}`,
      inputSchema: {
        merchant: z.string().trim().min(1).max(120).describe("Nama tagihan/merchant."),
        amount: amountSchema,
        category: z.string().trim().min(1).max(60).describe("Nama kategori expense dari list_categories."),
        walletId: idSchema.describe("id dompet pembayar default dari list_wallets."),
        dueDay: z.number().int().min(1).max(31).describe("Tanggal jatuh tempo setiap bulan (1-31)."),
        isActive: z.boolean().default(true),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const rule = await createRecurringRule(db, args, {
          auditAction: "mcp_create_recurring_bill",
          auditSource: "mcp",
        });
        return { ok: true, rule };
      }),
  );

  server.registerTool(
    "update_recurring_bill",
    {
      title: "Ubah tagihan rutin",
      description: `Mengubah aturan tagihan rutin yang sudah ada berdasarkan id (nama, nominal, kategori, dompet, tanggal jatuh tempo, atau status aktif).${CONFIRM}`,
      inputSchema: {
        id: idSchema.describe("id tagihan rutin dari list_recurring_bills."),
        merchant: z.string().trim().min(1).max(120).optional(),
        amount: amountSchema.optional(),
        category: z.string().trim().min(1).max(60).optional(),
        walletId: idSchema.optional(),
        dueDay: z.number().int().min(1).max(31).optional(),
        isActive: z.boolean().optional(),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const { id, ...patch } = args;
        const rule = await updateRecurringRule(db, id, patch, {
          auditAction: "mcp_update_recurring_bill",
          auditSource: "mcp",
        });
        return { ok: true, rule };
      }),
  );
}
