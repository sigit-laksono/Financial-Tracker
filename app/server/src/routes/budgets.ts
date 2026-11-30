import { and, eq, inArray, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { upsertBudgetSchema, copyPreviousBudgetsSchema } from "../../../shared/src/schemas";
import type { AppDb } from "../db";
import { budgets, categories } from "../db/schema";
import {
  computeSpentByCategoryInBounds,
  getBudgetSummary,
  resolveBudgetsForPeriod,
} from "../lib/budgetService";
import { isValidYearMonth, jakartaToday, periodBounds, periodForDate, shiftMonth } from "../lib/dates";
import { getSettings } from "../lib/settingsService";

export function createBudgetRoutes(db: AppDb) {
  const router = new Hono();

  router.get("/", async (c) => {
    const queryPeriod = c.req.query("period");
    if (queryPeriod !== undefined && !isValidYearMonth(queryPeriod)) {
      return c.json({ error: "Parameter period harus YYYY-MM yang valid." }, 400);
    }

    const today = jakartaToday();
    const settings = await getSettings(db);
    const requestedPeriod =
      queryPeriod ??
      periodForDate(today, "gajian", settings.gajianStartDay, settings.cardCutoffDay);
    const bounds = periodBounds(
      requestedPeriod,
      "gajian",
      settings.gajianStartDay,
      settings.cardCutoffDay,
    );

    const [budgetRows, categoryRows] = await Promise.all([
      db.select().from(budgets),
      db.select({ name: categories.name, type: categories.type }).from(categories),
    ]);

    const spentByCategory = await computeSpentByCategoryInBounds(
      db,
      bounds.start,
      bounds.end,
      categoryRows,
    );

    const items = resolveBudgetsForPeriod(
      budgetRows,
      requestedPeriod,
      spentByCategory,
      bounds.end,
      today,
      bounds.start,
    );

    return c.json({ period: requestedPeriod, budgets: items });
  });

  router.get("/summary", async (c) => {
    return c.json(await getBudgetSummary(db, c.req.query("period")));
  });
  router.post("/copy-previous", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = copyPreviousBudgetsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Target periode tidak valid." }, 400);
    }

    const { targetPeriod } = parsed.data;
    const sourcePeriod = shiftMonth(targetPeriod, -1);

    const relevantRows = await db
      .select()
      .from(budgets)
      .where(inArray(budgets.period, [sourcePeriod, targetPeriod]));

    const existingTargetCats = new Set(
      relevantRows
        .filter((b) => b.period === targetPeriod)
        .map((b) => b.category.trim().toLowerCase()),
    );

    const toInsert = relevantRows
      .filter(
        (b) =>
          b.period === sourcePeriod &&
          b.limitAmount > 0 &&
          !b.category.toLowerCase().startsWith("bucket:") &&
          !existingTargetCats.has(b.category.trim().toLowerCase()),
      )
      .map((b) => ({
        category: b.category,
        categoryId: b.categoryId,
        period: targetPeriod,
        limitAmount: b.limitAmount,
      }));

    if (toInsert.length > 0) {
      await db.insert(budgets).values(toInsert).onConflictDoNothing();
    }

    return c.json({ ok: true, copiedCount: toInsert.length });
  });

  router.put("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = upsertBudgetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data budget tidak valid." }, 400);
    }

    const trimmedCategory = parsed.data.category.trim();
    const lowerCategory = trimmedCategory.toLowerCase();
    const isBucketKey =
      lowerCategory === "bucket:needs" ||
      lowerCategory === "bucket:wants" ||
      lowerCategory === "bucket:savings";

    const expenseCats = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.type, "expense"));
    const matchedCat = expenseCats.find(
      (cat) => cat.name.trim().toLowerCase() === lowerCategory,
    );
    if (!isBucketKey && !matchedCat) {
      return c.json({ error: "Kategori pengeluaran tidak ditemukan." }, 400);
    }
    const canonicalName = isBucketKey ? lowerCategory : matchedCat!.name;

    if (parsed.data.limitAmount <= 0) {
      // Clear both period and "default" fallback so removing a budget does not silently revert.
      const periodsToDelete =
        parsed.data.period === "default" ? ["default"] : [parsed.data.period, "default"];
      await db
        .delete(budgets)
        .where(
          and(
            inArray(budgets.period, periodsToDelete),
            matchedCat
              ? or(
                  eq(budgets.categoryId, matchedCat.id),
                  sql`LOWER(TRIM(${budgets.category})) = LOWER(TRIM(${canonicalName}))`,
                )
              : sql`LOWER(TRIM(${budgets.category})) = LOWER(TRIM(${canonicalName}))`,
          ),
        );
      return c.json({ ok: true, budget: null });
    }

    const existing = await db
      .select()
      .from(budgets)
      .where(and(eq(budgets.category, canonicalName), eq(budgets.period, parsed.data.period)))
      .limit(1);

    const values = {
      category: canonicalName,
      categoryId: matchedCat?.id ?? null,
      period: parsed.data.period,
      limitAmount: parsed.data.limitAmount,
    };
    // Upsert on the unique (category, period) index so a double-submit updates instead of
    // failing with a duplicate-key 500.
    const [saved] = await db
      .insert(budgets)
      .values(values)
      .onConflictDoUpdate({
        target: [budgets.category, budgets.period],
        set: {
          limitAmount: values.limitAmount,
          categoryId: sql`COALESCE(excluded.category_id, ${budgets.categoryId})`,
          updatedAt: new Date(),
        },
      })
      .returning();

    return c.json({ ok: true, budget: saved }, existing[0] ? 200 : 201);
  });

  router.delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "ID budget tidak valid." }, 400);

    await db.delete(budgets).where(eq(budgets.id, id));
    return c.json({ ok: true });
  });

  return router;
}
