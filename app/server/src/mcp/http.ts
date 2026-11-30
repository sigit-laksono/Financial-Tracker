import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Hono } from "hono";
import type { AppDb } from "../db";
import { createMcpAuthMiddleware, McpAuthLimiter } from "./auth";
import type { McpConfig } from "./config";
import { createMcpServer } from "./server";

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Mounts the remote MCP endpoint. Stateless Streamable HTTP with plain JSON responses: every
 * POST gets a fresh server + transport, so redeploys never strand a session and no SSE stream
 * has to survive the reverse proxy.
 */
export function mountMcp(app: Hono, db: AppDb, config: McpConfig) {
  if (!config.enabled) {
    app.all("/mcp", (c) => c.json({ error: "Endpoint MCP tidak aktif." }, 404));
    return;
  }

  app.use("/mcp", createMcpAuthMiddleware(config, new McpAuthLimiter()));

  app.post("/mcp", async (c) => {
    const contentType = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (contentType !== "application/json") {
      return c.json(
        { error: "Content-Type harus application/json.", code: "UNSUPPORTED_MEDIA_TYPE" },
        415,
      );
    }

    const server = createMcpServer(db, { readOnly: config.readOnly });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_BODY_BYTES,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  });

  app.all("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "Gunakan POST untuk endpoint MCP.", code: "METHOD_NOT_ALLOWED" }, 405);
  });
}
