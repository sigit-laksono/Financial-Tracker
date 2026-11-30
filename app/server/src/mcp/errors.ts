import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { DomainError } from "../lib/errors";

export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/** Points the agent at the tool that lists valid ids for the thing it got wrong. */
function hintFor(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("dompet") || m.includes("saldo") || m.includes("limit")) {
    return " Panggil list_wallets untuk melihat id dompet, saldo, dan sisa limit yang valid.";
  }
  if (m.includes("kategori")) {
    return " Panggil list_categories untuk melihat nama kategori yang valid per tipe transaksi.";
  }
  if (m.includes("cicilan") || m.includes("tagihan cc") || m.includes("kartu kredit")) {
    return " Panggil list_debts_and_installments untuk melihat id cicilan dan siklus tagihan yang belum lunas.";
  }
  if (m.includes("tagihan rutin")) {
    return " Panggil list_recurring_bills untuk melihat id tagihan rutin.";
  }
  if (m.includes("target tabungan")) {
    return " Panggil list_goals untuk melihat id target tabungan.";
  }
  return "";
}

/**
 * Turns a thrown error into a tool result the model can read and act on. Business errors keep
 * their message; unexpected errors are logged to stderr and reported generically.
 */
export function toToolError(err: unknown): CallToolResult {
  if (err instanceof DomainError) {
    return errorResult(`${err.message}${hintFor(err.message)} (code: ${err.code})`);
  }
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    return errorResult(`Input tidak valid${where}: ${issue?.message ?? "periksa parameter."}`);
  }
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      event: "mcp_tool_error",
      message: err instanceof Error ? err.message : String(err),
    }),
  );
  return errorResult("Terjadi kesalahan internal server. Coba lagi nanti.");
}

/** Runs a tool body and converts any error into an `isError` result. */
export async function runTool(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return jsonResult(await fn());
  } catch (err) {
    return toToolError(err);
  }
}
