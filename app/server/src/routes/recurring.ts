import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  createRecurringRuleSchema,
  payRecurringRuleSchema,
  updateRecurringRuleSchema,
} from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { recurringRules } from "../db/schema";
import { recordAuditLog } from "../lib/auditService";
import {
  createRecurringRule,
  listRecurringRules,
  payRecurringRule,
  updateRecurringRule,
} from "../lib/recurringService";

export function createRecurringRoutes(db: AppDb) {
  const router = new Hono();

  router.get("/", async (c) => {
    return c.json({ rules: await listRecurringRules(db) });
  });

  router.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createRecurringRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data tagihan rutin tidak valid." },
        400,
      );
    }

    const rule = await createRecurringRule(db, parsed.data);
    return c.json({ ok: true, rule }, 201);
  });

  const handleUpdate = async (c: import("hono").Context) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID aturan tidak valid." }, 400);

    const body = await c.req.json().catch(() => null);
    const parsed = updateRecurringRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data edit tidak valid." }, 400);
    }

    const updated = await updateRecurringRule(db, id, parsed.data);
    return c.json({ ok: true, rule: updated });
  };

  router.patch("/:id", handleUpdate);
  router.put("/:id", handleUpdate);

  router.delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID aturan tidak valid." }, 400);

    const [existing] = await db
      .select()
      .from(recurringRules)
      .where(eq(recurringRules.id, id))
      .limit(1);
    if (!existing) return c.json({ error: "Aturan tagihan rutin tidak ditemukan." }, 404);

    await db.delete(recurringRules).where(eq(recurringRules.id, id));

    await recordAuditLog(db, {
      entityType: "recurring_rule",
      entityId: id,
      action: "delete",
      before: {
        merchant: existing.merchant,
        amount: existing.amount,
        category: existing.category,
        walletId: existing.walletId,
      },
      after: null,
    });

    return c.json({ ok: true });
  });

  router.post("/:id/pay", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID aturan tidak valid." }, 400);

    const body = await c.req.json().catch(() => ({}));
    const parsed = payRecurringRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Data pembayaran tidak valid." },
        400,
      );
    }

    const result = await payRecurringRule(db, id, parsed.data);
    return c.json(
      {
        ok: true,
        alreadyPaid: result.alreadyPaid,
        transactionId: result.transactionId,
        period: result.period,
      },
      result.alreadyPaid ? 200 : 201,
    );
  });

  return router;
}
