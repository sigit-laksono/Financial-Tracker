import type { AppDb } from "../db";
import {
  getCycleSettings,
  listActiveCategories,
  listActiveWalletsWithBalance,
} from "../lib/catalogService";

/**
 * Compact, agent-facing projections. They leave out UI-only fields (colors, sort order) and
 * private ones (account numbers, PIN data) to keep responses small and safe to show to a model.
 */
export async function walletsView(db: AppDb) {
  const rows = await listActiveWalletsWithBalance(db);
  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    type: w.type,
    role: w.role,
    balance: w.balance,
    ...(w.type === "credit_card"
      ? {
          creditLimit: w.creditLimit,
          limitUsed: w.limitUsed,
          availableLimit: w.creditLimit != null ? w.creditLimit - w.limitUsed : null,
          currentCycleSpend: w.currentCycleSpend,
        }
      : {}),
  }));
}

export async function categoriesView(db: AppDb) {
  const rows = await listActiveCategories(db);
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    bucket: c.bucket,
    isMandatory: c.isMandatory,
  }));
}

export async function settingsView(db: AppDb) {
  return (
    (await getCycleSettings(db)) ?? {
      gajianStartDay: 25,
      cardCutoffDay: 20,
      statementDay: 21,
      cardPaymentDay: 25,
      defaultSalaryWalletId: null,
    }
  );
}
