import { z } from "zod";

export const idempotencyKeySchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_-]{8,100}$/,
    "idempotencyKey harus 8-100 karakter huruf, angka, '-' atau '_'.",
  )
  .describe(
    "Kunci unik buatan agent untuk aksi ini (mis. UUID). Pakai kunci yang SAMA saat mengulang panggilan yang gagal/timeout supaya tidak tercatat dua kali; pakai kunci BARU untuk aksi baru.",
  );

/**
 * sourceRef values derived from an idempotency key. Goal refs must keep the `goal:<id>:` prefix
 * that goalLedger uses to revert progress when the transfer is deleted.
 */
export const mcpSourceRef = {
  transaction: (key: string) => `mcp:tx:${key}`,
  transfer: (key: string) => `mcp:transfer:${key}`,
  goal: (goalId: number, key: string) => `goal:${goalId}:mcp:${key}`,
  settlement: (key: string) => `mcp:settle:${key}`,
};
