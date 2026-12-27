import { useMemo } from "react";
import type { DebtsDto, RecurringRuleDto } from "../lib/api";
import { formatPeriodRangeLabel, formatRupiah, formatShortDate, jakartaToday } from "../lib/format";
import { Card } from "@astryxdesign/core/Card";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { Button } from "./UI";

/** Whole days from `today` to `isoDate` (negative when overdue). */
export function daysUntil(isoDate: string, today: string): number {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function dueCountdownLabel(days: number): string {
  if (days === 0) return "Hari ini";
  if (days === 1) return "Besok";
  if (days > 1) return `${days} hari lagi`;
  return `Terlambat ${Math.abs(days)} hari`;
}

/** Overdue or due within 3 days: shown in the destructive color. */
export function isDueUrgent(days: number): boolean {
  return days <= 3;
}

export type ObligationItem =
  | {
      type: "installment";
      key: string;
      dueDate: string;
      amount: number;
      installment: DebtsDto["installments"][number];
    }
  | {
      type: "cc_bill";
      key: string;
      dueDate: string;
      amount: number;
      walletId: number;
      walletName: string;
      cycleKey: string;
      unpaidInstallmentIds: number[];
    }
  | {
      type: "recurring_bill";
      key: string;
      dueDate: string;
      amount: number;
      rule: RecurringRuleDto;
    };

export function computeCycleBurden(
  data: DebtsDto,
  today = jakartaToday(),
  recurringBills: RecurringRuleDto[] = [],
) {
  const cards = data.cards ?? [];
  const cardIds = new Set(cards.map((c) => c.walletId));
  const cardInstallmentAccountIds = new Set(
    data.accounts
      .filter(
        (a) =>
          a.kind === "card_installment" &&
          ((a.walletId !== null && cardIds.has(a.walletId)) ||
            (a.walletId === null && cards.length === 1)),
      )
      .map((a) => a.id),
  );

  const installmentItems: ObligationItem[] = data.installments
    .filter(
      (i) =>
        !i.accountClosed &&
        i.status === "upcoming" &&
        i.direction !== "receivable" &&
        !cardInstallmentAccountIds.has(i.accountId),
    )
    .map((i) => ({
      type: "installment",
      key: `inst-${i.id}`,
      dueDate: i.dueDate,
      amount: i.plannedAmount,
      installment: i,
    }));

  const ccItems: ObligationItem[] = cards.flatMap((card) =>
    card.cycleSummaries
      .filter((c) => c.remainingBill > 0 && c.closingDate <= today)
      .map((c) => ({
        type: "cc_bill" as const,
        key: `cc-${card.walletId}-${c.cycleKey}`,
        dueDate: c.dueDate,
        amount: c.remainingBill,
        walletId: card.walletId,
        walletName: card.walletName,
        cycleKey: c.cycleKey,
        unpaidInstallmentIds: c.unpaidInstallmentIds,
      })),
  );

  const recurringItems: ObligationItem[] = recurringBills
    .filter((b) => b.isActive !== false && !b.isPaidThisCycle)
    .map((b) => ({
      type: "recurring_bill" as const,
      key: `rec-${b.id}`,
      dueDate: b.dueDateThisCycle ?? data.gajianCycle.end,
      amount: b.amount,
      rule: b,
    }));

  const debtAndCcObligations = [...installmentItems, ...ccItems].sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate),
  );
  const cycleObligations = [
    ...debtAndCcObligations.filter((o) => o.dueDate <= data.gajianCycle.end),
    ...recurringItems,
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const cycleDebtBurden = cycleObligations.reduce((sum, o) => sum + o.amount, 0);
  const nextPayable = debtAndCcObligations.find((o) => o.dueDate > data.gajianCycle.end) ?? null;

  const paidLoanInCycle = data.installments
    .filter(
      (i) =>
        !i.accountClosed &&
        i.status === "paid" &&
        i.direction !== "receivable" &&
        i.accountKind !== "payroll" &&
        !cardInstallmentAccountIds.has(i.accountId) &&
        i.dueDate >= data.gajianCycle.start &&
        i.dueDate <= data.gajianCycle.end,
    )
    .reduce((sum, i) => sum + (i.actualAmount ?? i.plannedAmount), 0);

  const paidCcInCycle = cards
    .flatMap((card) =>
      card.cycleSummaries.filter(
        (c) =>
          c.closingDate <= today &&
          c.dueDate >= data.gajianCycle.start &&
          c.dueDate <= data.gajianCycle.end,
      ),
    )
    .reduce((sum, c) => sum + Math.max(0, c.totalBill - c.remainingBill), 0);

  const paidRecurringInCycle = recurringBills
    .filter((b) => b.isActive !== false && b.isPaidThisCycle)
    .reduce((sum, b) => sum + b.amount, 0);

  const paidCycleTotal = paidLoanInCycle + paidCcInCycle + paidRecurringInCycle;

  return {
    payableObligations: debtAndCcObligations,
    cycleObligations,
    cycleDebtBurden,
    paidCycleTotal,
    nextPayable,
  };
}

const DEFAULT_MAX_CYCLE_ITEMS = 3;

/**
 * Beban Siklus Ini: payable bills due by the end of the current salary (gajian) cycle,
 * overdue ones included. Shared by Home and the Kartu & Utang summary.
 */
export function CycleBurdenCard({
  data,
  recurringBills,
  title = "Tagihan Siklus",
  subtitle,
  maxItems = DEFAULT_MAX_CYCLE_ITEMS,
  onPayInstallment,
  onPayCcCycle,
  onPayRecurring,
  isPayingRecurring = false,
  onOpenDebts,
}: {
  data: DebtsDto;
  recurringBills?: RecurringRuleDto[];
  title?: string;
  subtitle?: string;
  maxItems?: number;
  onPayInstallment: (installmentId: number) => void;
  onPayCcCycle: (cycleKey: string, installmentIds: number[], ccWalletId?: number) => void;
  onPayRecurring?: (ruleId: number) => void;
  isPayingRecurring?: boolean;
  /** When set, the header shows a "Lihat semua" link to the Kartu & Utang page. */
  onOpenDebts?: () => void;
}) {
  const { isMasked } = usePrivacyMode();
  const today = jakartaToday();
  const { cycleObligations, cycleDebtBurden, paidCycleTotal, nextPayable } = useMemo(
    () => computeCycleBurden(data, today, recurringBills ?? []),
    [data, today, recurringBills],
  );
  const obligationName = (o: ObligationItem) =>
    o.type === "cc_bill"
      ? `Tagihan ${o.walletName}`
      : o.type === "recurring_bill"
        ? o.rule.merchant
        : o.installment.accountName;

  const headerSubtitle =
    subtitle ?? formatPeriodRangeLabel(data.gajianCycle.start, data.gajianCycle.end);

  return (
    <Card variant="default" padding={5} className="h-full">
      <div className="flex h-full flex-col justify-between gap-3">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">{title}</h2>
              <span className="text-xs text-[var(--muted-foreground)]">{headerSubtitle}</span>
            </div>
            <div className="flex items-center gap-2">
              {onOpenDebts && (
                <button
                  type="button"
                  onClick={onOpenDebts}
                  className="inline-flex h-8 items-center rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--color-border-emphasized)]"
                >
                  Lihat semua
                </button>
              )}
            </div>
          </div>

          {cycleObligations.length > 0 ? (
            <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              {cycleObligations.slice(0, maxItems).map((o) => {
                const days = daysUntil(o.dueDate, today);
                const isPayroll = o.type === "installment" && o.installment.accountKind === "payroll";
                const isRecurring = o.type === "recurring_bill";
                const urgent = isDueUrgent(days);
                return (
                  <div key={o.key} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          urgent
                            ? "bg-[var(--destructive)]"
                            : isPayroll
                              ? "bg-[var(--highlight)]"
                              : "bg-[var(--color-accent)]"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[var(--foreground)]">
                          {obligationName(o)}
                        </p>
                        <p className="truncate text-xs text-[var(--muted-foreground)]">
                          {formatShortDate(o.dueDate)} ·{" "}
                          <span
                            className={`whitespace-nowrap ${
                              urgent ? "font-bold text-[var(--destructive)]" : "font-semibold"
                            }`}
                          >
                            {dueCountdownLabel(days)}
                          </span>
                          {isPayroll ? " · Otomatis" : isRecurring ? " · Rutin" : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums font-mono text-sm font-bold text-[var(--foreground)]">
                        {formatRupiah(o.amount, isMasked)}
                      </span>
                      {o.type === "cc_bill" ? (
                        <Button
                          size="sm"
                          onClick={() => onPayCcCycle(o.cycleKey, o.unpaidInstallmentIds, o.walletId)}
                          className="min-h-[36px] px-3"
                        >
                          Bayar
                        </Button>
                      ) : o.type === "recurring_bill" ? (
                        onPayRecurring && (
                          <Button
                            size="sm"
                            disabled={isPayingRecurring}
                            onClick={() => onPayRecurring(o.rule.id)}
                            className="min-h-[36px] px-3"
                          >
                            Bayar
                          </Button>
                        )
                      ) : (
                        !isPayroll && (
                          <Button
                            size="sm"
                            onClick={() => onPayInstallment(o.installment.id)}
                            className="min-h-[36px] px-3"
                          >
                            Bayar
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
              {cycleObligations.length > maxItems && (
                <p className="pt-2.5 text-xs text-[var(--muted-foreground)]">
                  +{cycleObligations.length - maxItems} tagihan lainnya di siklus ini
                </p>
              )}
            </div>
          ) : (
            <p className="border-t border-[var(--border)] pt-3 text-xs text-[var(--muted-foreground)]">
              Semua tagihan siklus ini sudah lunas.
              {nextPayable && (
                <>
                  {" "}
                  Berikutnya:{" "}
                  <strong className="text-[var(--foreground)]">{obligationName(nextPayable)}</strong>{" "}
                  · {formatShortDate(nextPayable.dueDate)} ·{" "}
                  {dueCountdownLabel(daysUntil(nextPayable.dueDate, today))}
                </>
              )}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
          <span className="truncate font-semibold text-[var(--muted-foreground)]">
            {paidCycleTotal > 0
              ? `Lunas ${formatRupiah(paidCycleTotal, isMasked)} · Sisa tagihan`
              : "Total sisa tagihan"}
          </span>
          <strong
            className={`tabular-nums shrink-0 font-mono text-sm font-extrabold ${
              isMasked ? "text-[var(--foreground)]" : "text-[var(--highlight-text)]"
            }`}
          >
            {formatRupiah(cycleDebtBurden, isMasked)}
          </strong>
        </div>
      </div>
    </Card>
  );
}
