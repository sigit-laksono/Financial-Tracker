import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  contributeGoalSchema,
  createGoalSchema,
  updateGoalSchema,
} from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { goals, wallets } from "../db/schema";
import { contributeGoal, listGoals } from "../lib/goalService";

async function validateGoalWallet(db: AppDb, walletId: number | null | undefined) {
  if (walletId == null) return null;
  const [wallet] = await db
    .select({ id: wallets.id, type: wallets.type })
    .from(wallets)
    .where(eq(wallets.id, walletId))
    .limit(1);
  if (!wallet) {
    return { status: 404 as const, error: "Dompet target tidak ditemukan." };
  }
  if (wallet.type === "credit_card") {
    return {
      status: 400 as const,
      error: "Dompet target tabungan tidak boleh berupa kartu kredit.",
    };
  }
  return null;
}

export function createGoalRoutes(db: AppDb) {
  const router = new Hono();

  router.get("/", async (c) => {
    return c.json(await listGoals(db));
  });

  router.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createGoalSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data target tabungan tidak valid." },
        400,
      );
    }

    const walletError = await validateGoalWallet(db, parsed.data.walletId);
    if (walletError) {
      return c.json({ error: walletError.error }, walletError.status);
    }

    const [created] = await db
      .insert(goals)
      .values({
        name: parsed.data.name,
        emoji: parsed.data.emoji ?? "🎯",
        targetAmount: parsed.data.targetAmount,
        currentAmount: parsed.data.currentAmount ?? 0,
        targetDate: parsed.data.targetDate ?? null,
        isEmergencyFund: parsed.data.isEmergencyFund ?? false,
        walletId: parsed.data.walletId ?? null,
        notes: parsed.data.notes ?? null,
      })
      .returning();

    return c.json({ ok: true, goal: created }, 201);
  });

  router.patch("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID goal tidak valid." }, 400);

    const body = await c.req.json().catch(() => null);
    const parsed = updateGoalSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data edit tidak valid." }, 400);
    }

    const [existing] = await db.select().from(goals).where(eq(goals.id, id)).limit(1);
    if (!existing) return c.json({ error: "Target tabungan tidak ditemukan." }, 404);

    const walletError = await validateGoalWallet(db, parsed.data.walletId);
    if (walletError) {
      return c.json({ error: walletError.error }, walletError.status);
    }

    const [updated] = await db
      .update(goals)
      .set({
        ...parsed.data,
        updatedAt: new Date(),
      })
      .where(eq(goals.id, id))
      .returning();

    return c.json({ ok: true, goal: updated });
  });

  router.delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID goal tidak valid." }, 400);

    await db.delete(goals).where(eq(goals.id, id));
    return c.json({ ok: true });
  });

  router.post("/:id/contribute", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID goal tidak valid." }, 400);

    const body = await c.req.json().catch(() => null);
    const parsed = contributeGoalSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data setoran tidak valid." }, 400);
    }

    const result = await contributeGoal(db, id, parsed.data);
    return c.json({ ok: true, ...result });
  });

  return router;
}
