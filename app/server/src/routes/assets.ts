import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createAssetSchema, updateAssetSchema } from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { assets } from "../db/schema";
import { getNetWorthSummary, mapAssetRow } from "../lib/catalogService";

export function createAssetRoutes(db: AppDb) {
  const router = new Hono();

  router.get("/", async (c) => {
    const rows = await db
      .select()
      .from(assets)
      .orderBy(desc(assets.valuationAmount), desc(assets.id));

    return c.json({ assets: rows.map(mapAssetRow) });
  });

  router.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createAssetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data aset tidak valid." }, 400);
    }

    const [created] = await db
      .insert(assets)
      .values({
        name: parsed.data.name,
        category: parsed.data.category,
        type: parsed.data.type,
        valuationAmount: parsed.data.valuationAmount,
        acquisitionCost: parsed.data.acquisitionCost ?? null,
        notes: parsed.data.notes ?? null,
      })
      .returning();

    if (!created) {
      return c.json({ error: "Gagal menyimpan data aset." }, 500);
    }

    return c.json({ ok: true, asset: mapAssetRow(created) }, 201);
  });

  router.patch("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: "ID aset tidak valid." }, 400);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = updateAssetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data edit aset tidak valid." },
        400,
      );
    }

    const [existing] = await db.select().from(assets).where(eq(assets.id, id)).limit(1);
    if (!existing) {
      return c.json({ error: "Aset tidak ditemukan." }, 404);
    }

    const [updated] = await db
      .update(assets)
      .set({
        ...parsed.data,
        updatedAt: new Date(),
      })
      .where(eq(assets.id, id))
      .returning();

    if (!updated) {
      return c.json({ error: "Gagal memperbarui data aset." }, 500);
    }

    return c.json({ ok: true, asset: mapAssetRow(updated) });
  });

  router.delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: "ID aset tidak valid." }, 400);
    }

    const [existing] = await db.select().from(assets).where(eq(assets.id, id)).limit(1);
    if (!existing) {
      return c.json({ error: "Aset tidak ditemukan." }, 404);
    }

    await db.delete(assets).where(eq(assets.id, id));

    return c.json({ ok: true, message: `Aset "${existing.name}" berhasil dihapus.` });
  });

  router.get("/net-worth-summary", async (c) => {
    return c.json(await getNetWorthSummary(db));
  });

  return router;
}
