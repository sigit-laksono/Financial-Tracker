export interface McpConfig {
  enabled: boolean;
  /** When true, write tools are not registered at all. */
  readOnly: boolean;
  apiKey: string | null;
  /** Browser origins allowed to call /mcp. Requests without an Origin header are not affected. */
  allowedOrigins: string[];
}

const MIN_API_KEY_LENGTH = 32;
const KNOWN_PLACEHOLDER_KEYS = new Set([
  "replace-with-at-least-32-random-characters",
  "replace-with-a-long-random-mcp-api-key-min-32-chars",
]);

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return value.trim().toLowerCase() === "true";
}

/**
 * Reads MCP settings from the environment. Disabled unless MCP_ENABLED=true; read-only unless
 * MCP_READ_ONLY=false. When enabled, an invalid key stops the server from starting.
 */
export function getMcpConfig(env: Record<string, string | undefined> = process.env): McpConfig {
  const enabled = parseBool(env.MCP_ENABLED, false);
  const readOnly = parseBool(env.MCP_READ_ONLY, true);
  const apiKey = env.MCP_API_KEY?.trim() || null;
  const allowedOrigins = (env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (enabled) {
    if (!apiKey || apiKey.length < MIN_API_KEY_LENGTH) {
      throw new Error(
        `MCP_API_KEY wajib diset minimal ${MIN_API_KEY_LENGTH} karakter saat MCP_ENABLED=true (contoh: openssl rand -hex 32).`,
      );
    }
    if (KNOWN_PLACEHOLDER_KEYS.has(apiKey)) {
      throw new Error("MCP_API_KEY masih memakai nilai contoh. Ganti dengan key acak.");
    }
    if (env.SESSION_SECRET && apiKey === env.SESSION_SECRET.trim()) {
      throw new Error("MCP_API_KEY tidak boleh sama dengan SESSION_SECRET.");
    }
  }

  return { enabled, readOnly, apiKey, allowedOrigins };
}
