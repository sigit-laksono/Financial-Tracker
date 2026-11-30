import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  isoDateSchema,
  MAX_PG_INT,
  splitItemSchema,
  yearMonthSchema,
} from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { recordAuditLog } from "../lib/auditService";
import { createTransferWithOptionalFee } from "../lib/cashLedger";
import { jakartaToday } from "../lib/dates";
import { settleObligations } from "../lib/debtEngine";
import { ValidationError } from "../lib/errors";
import { contributeGoal } from "../lib/goalService";
import { payRecurringRule } from "../lib/recurringService";
import { createTransaction } from "../lib/transactionService";
import { runTool } from "./errors";
import { idempotencyKeySchema, mcpSourceRef } from "./idempotency";

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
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
      description: `Mencatat satu pengeluaran (expense) atau pemasukan (income). Pemasukan tidak bisa ke kartu kredit; pengeluaran kartu kredit dicek terhadap sisa limit. Gunakan 'splits' untuk membagi satu nominal ke beberapa kategori (total split harus sama dengan amount).${CONFIRM}`,
      inputSchema: {
        idempotencyKey: idempotencyKeySchema,
        type: z.enum(["expense", "income"]),
        merchant: z.string().trim().min(1).max(120).describe("Nama merchant/keterangan singkat."),
        amount: amountSchema,
        category: z.string().trim().min(1).max(60).describe("Nama kategori dari list_categories."),
        walletId: idSchema.describe("id dompet dari list_wallets."),
        transactionDate: dateSchema,
        note: noteSchema,
        splits: z.array(splitItemSchema).max(20).optional(),
      },
      annotations: WRITE,
    },
    (args) =>
      runTool(async () => {
        const result = await createTransaction(db, {
          type: args.type,
          merchant: args.merchant,
          amount: args.amount,
          category: args.category,
          walletId: args.walletId,
          transactionDate: args.transactionDate ?? jakartaToday(),
          note: args.note,
          splits: args.splits,
          source: "mcp",
          sourceRef: mcpSourceRef.transaction(args.idempotencyKey),
        });
        if (!result.duplicate) {
          await auditMcp(db, "record_transaction", "transaction", result.id, {
            idempotencyKey: args.idempotencyKey,
            type: args.type,
            amount: args.amount,
            walletId: args.walletId,
            category: args.category,
          });
        }
        return { ok: true, id: result.id, duplicate: result.duplicate };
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
}
