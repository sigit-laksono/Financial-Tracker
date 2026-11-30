import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../app";
import { signSessionToken } from "../lib/auth";
import { getMcpConfig, type McpConfig } from "../mcp/config";
import { setupTestContext, type TestContext } from "./testHelper";

const SESSION_SECRET = "test-secret-key-32-chars-long!!";
const API_KEY = "mcp-test-key-0123456789abcdef0123456789";

function mcpApp(ctx: TestContext, overrides: Partial<McpConfig> = {}) {
  return createApp(ctx.db, {
    secret: SESSION_SECRET,
    logRequests: false,
    mcp: { enabled: true, readOnly: true, apiKey: API_KEY, allowedOrigins: [], ...overrides },
  });
}

const INIT_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "http-test", version: "1.0.0" },
  },
});

function post(app: ReturnType<typeof createApp>, headers: Record<string, string>, body = INIT_BODY) {
  return app.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body,
  });
}

describe("MCP HTTP endpoint", () => {
  it("rejects missing, wrong, and session-secret tokens and the PIN cookie", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx);
      const noToken = await post(app, {});
      expect(noToken.status).toBe(401);
      expect(noToken.headers.get("www-authenticate")).toContain("Bearer");

      expect((await post(app, { Authorization: "Bearer wrong-token" })).status).toBe(401);
      expect((await post(app, { Authorization: `Bearer ${SESSION_SECRET}` })).status).toBe(401);
      expect((await post(app, { Authorization: API_KEY })).status).toBe(401);

      const cookie = `ft_session=${signSessionToken(SESSION_SECRET)}`;
      expect((await post(app, { Cookie: cookie })).status).toBe(401);
    } finally {
      await ctx.cleanup();
    }
  });

  it("accepts the API key and answers JSON-RPC as plain JSON", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx);
      const init = await post(app, { Authorization: `Bearer ${API_KEY}` });
      expect(init.status).toBe(200);
      expect(init.headers.get("content-type")).toContain("application/json");
      const initBody = await init.json();
      expect(initBody.result.serverInfo.name).toBe("financial-tracker");

      const call = await post(
        app,
        { Authorization: `Bearer ${API_KEY}` },
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "list_wallets", arguments: {} },
        }),
      );
      expect(call.status).toBe(200);
      const callBody = await call.json();
      expect(callBody.result.isError).toBeFalsy();
      expect(JSON.parse(callBody.result.content[0].text).length).toBeGreaterThan(0);
    } finally {
      await ctx.cleanup();
    }
  });

  it("works end to end with the SDK's HTTP client", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx, { readOnly: false });
      const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
        requestInit: { headers: { Authorization: `Bearer ${API_KEY}` } },
        fetch: (input, init) => Promise.resolve(app.request(String(input), init)),
      });
      const client = new Client({ name: "sdk-http-test", version: "1.0.0" });
      await client.connect(transport);
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("record_transaction");
      const res = await client.callTool({ name: "list_categories", arguments: {} });
      expect(res.isError).toBeFalsy();
      await client.close();
    } finally {
      await ctx.cleanup();
    }
  });

  it("rejects disallowed browser origins and non-JSON bodies", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx, { allowedOrigins: ["https://agent.example.com"] });
      const auth = { Authorization: `Bearer ${API_KEY}` };
      expect((await post(app, { ...auth, Origin: "https://evil.example" })).status).toBe(403);
      expect((await post(app, { ...auth, Origin: "https://agent.example.com" })).status).toBe(200);

      const plain = await app.request("/mcp", {
        method: "POST",
        headers: { ...auth, "Content-Type": "text/plain" },
        body: INIT_BODY,
      });
      expect(plain.status).toBe(415);
    } finally {
      await ctx.cleanup();
    }
  });

  it("answers 405 to GET and 404 when disabled", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx);
      const get = await app.request("/mcp", { headers: { Authorization: `Bearer ${API_KEY}` } });
      expect(get.status).toBe(405);

      const disabled = mcpApp(ctx, { enabled: false });
      expect((await post(disabled, { Authorization: `Bearer ${API_KEY}` })).status).toBe(404);
      // The default app (no MCP_* env) keeps the endpoint off.
      expect((await post(ctx.app, { Authorization: `Bearer ${API_KEY}` })).status).toBe(404);
    } finally {
      await ctx.cleanup();
    }
  });

  it("throttles repeated wrong tokens with 429", async () => {
    const ctx = await setupTestContext();
    try {
      const app = mcpApp(ctx);
      for (let i = 0; i < 10; i++) {
        expect((await post(app, { Authorization: `Bearer wrong-${i}` })).status).toBe(401);
      }
      const blocked = await post(app, { Authorization: "Bearer wrong-again" });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("MCP config", () => {
  it("is off and read-only by default", () => {
    expect(getMcpConfig({})).toEqual({
      enabled: false,
      readOnly: true,
      apiKey: null,
      allowedOrigins: [],
    });
  });

  it("refuses to enable with a weak, placeholder, or reused key", () => {
    expect(() => getMcpConfig({ MCP_ENABLED: "true" })).toThrow();
    expect(() => getMcpConfig({ MCP_ENABLED: "true", MCP_API_KEY: "short" })).toThrow();
    expect(() =>
      getMcpConfig({
        MCP_ENABLED: "true",
        MCP_API_KEY: "replace-with-a-long-random-mcp-api-key-min-32-chars",
      }),
    ).toThrow();
    expect(() =>
      getMcpConfig({ MCP_ENABLED: "true", MCP_API_KEY: API_KEY, SESSION_SECRET: API_KEY }),
    ).toThrow();
    expect(
      getMcpConfig({
        MCP_ENABLED: "true",
        MCP_READ_ONLY: "false",
        MCP_API_KEY: API_KEY,
        MCP_ALLOWED_ORIGINS: "https://a.example, https://b.example",
      }),
    ).toEqual({
      enabled: true,
      readOnly: false,
      apiKey: API_KEY,
      allowedOrigins: ["https://a.example", "https://b.example"],
    });
  });
});
