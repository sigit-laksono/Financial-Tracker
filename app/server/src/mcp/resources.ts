import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppDb } from "../db";
import { categoriesView, settingsView, walletsView } from "./views";

function jsonResource(
  server: McpServer,
  name: string,
  uri: string,
  description: string,
  load: () => Promise<unknown>,
) {
  server.registerResource(
    name,
    uri,
    { title: name, description, mimeType: "application/json" },
    async (resourceUri) => ({
      contents: [
        { uri: resourceUri.href, mimeType: "application/json", text: JSON.stringify(await load()) },
      ],
    }),
  );
}

export function registerResources(server: McpServer, db: AppDb) {
  jsonResource(
    server,
    "wallets",
    "finance://wallets",
    "Dompet aktif beserta saldo saat ini; kartu kredit juga menyertakan limit dan sisa limit.",
    () => walletsView(db),
  );
  jsonResource(
    server,
    "categories",
    "finance://categories",
    "Kategori aktif (expense/income) beserta bucket 50/30/20: needs, wants, savings.",
    () => categoriesView(db),
  );
  jsonResource(
    server,
    "settings",
    "finance://settings",
    "Pengaturan siklus: tanggal mulai gajian, cut-off, tanggal tagihan, dan jatuh tempo kartu kredit.",
    () => settingsView(db),
  );
}
