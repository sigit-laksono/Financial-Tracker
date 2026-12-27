import { Card } from "@astryxdesign/core/Card";
import { IconButton } from "@astryxdesign/core/IconButton";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { formatRupiah } from "../lib/format";
import { EyeIcon, EyeOffIcon, TransferIcon } from "./Icons";
import { HelpTooltip } from "./HelpTooltip";
import { Badge } from "./UI";

export function DailyHeroCard({
  totalIncome = 0,
  totalExpense = 0,
  todaySpent = 0,
  actions,
  showPrivacyToggle = false,
  installmentExpense: _installmentExpense,
  dailyAllowance: _dailyAllowance,
  safeToSpend: _safeToSpend,
  upcomingCcCyclesSum: _upcomingCcCyclesSum,
  pacingLabel: _pacingLabel,
  pacingTone: _pacingTone,
}: {
  totalIncome: number;
  totalExpense: number;
  installmentExpense?: number;
  todaySpent?: number;
  actions?: React.ReactNode;
  showPrivacyToggle?: boolean;
  dailyAllowance?: number;
  safeToSpend?: number;
  upcomingCcCyclesSum?: number;
  pacingLabel?: string;
  pacingTone?: "soft" | "primary" | "highlight" | "danger";
}) {
  const { isMasked, toggle } = usePrivacyMode();

  const netCashflow = totalIncome - totalExpense;
  const isSurplus = netCashflow >= 0;

  return (
    <Card variant="default" padding={5} className="h-full">
      <div className="flex h-full flex-col justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background-muted)] px-2.5 py-1 text-xs font-semibold text-[var(--color-text-primary)]">
                <TransferIcon className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
                <span>Arus Kas Siklus Ini</span>
              </div>
              <Badge tone={isMasked ? "neutral" : isSurplus ? "soft" : "danger"}>
                {isMasked ? "Mode Privasi" : isSurplus ? "Surplus Kas" : "Defisit Kas"}
              </Badge>
            </div>

            {todaySpent > 0 && (
              <span className="text-xs text-[var(--color-text-secondary)]">
                Belanja hari ini:{" "}
                <strong className="font-mono font-bold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(todaySpent, isMasked)}
                </strong>
              </span>
            )}
          </div>

          <div className="mt-4">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
                Selisih Arus Kas
              </span>
              <HelpTooltip
                title="Arus Kas Bersih (Net Cashflow)"
                content="Total pemasukan dikurangi seluruh pengeluaran pada siklus berjalan ini. Angka positif menandakan surplus/hemat, sedangkan negatif menandakan defisit."
              />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <p
                className={`tabular-nums font-mono text-3xl sm:text-4xl font-bold tracking-tight ${
                  isMasked
                    ? "text-[var(--color-text-primary)]"
                    : isSurplus
                      ? "text-[var(--color-text-success)]"
                      : "text-[var(--color-text-error)]"
                }`}
              >
                {isMasked ? "" : isSurplus ? "+" : "−"}
                {formatRupiah(Math.abs(netCashflow), isMasked)}
              </p>
              {showPrivacyToggle && (
                <IconButton
                  label={isMasked ? "Tampilkan nominal" : "Sembunyikan nominal"}
                  variant="ghost"
                  size="md"
                  icon={isMasked ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
                  onClick={toggle}
                />
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-background-muted)] p-3">
              <span
                className={`block text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider ${
                  isMasked ? "text-[var(--color-text-secondary)]" : "text-[var(--color-text-success)]"
                }`}
              >
                Total Pemasukan
              </span>
              <span
                className={`mt-1 block metric-value-compact font-bold ${
                  isMasked ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-success)]"
                }`}
              >
                {formatRupiah(totalIncome, isMasked)}
              </span>
            </div>

            <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-background-muted)] p-3">
              <span
                className={`block text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider ${
                  isMasked ? "text-[var(--color-text-secondary)]" : "text-[var(--color-text-error)]"
                }`}
              >
                Total Pengeluaran
              </span>
              <span
                className={`mt-1 block metric-value-compact font-bold ${
                  isMasked ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-error)]"
                }`}
              >
                {formatRupiah(totalExpense, isMasked)}
              </span>
            </div>
          </div>
        </div>

        {actions && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border)] pt-3.5">
            {actions}
          </div>
        )}
      </div>
    </Card>
  );
}

export const CashflowHeroCard = DailyHeroCard;
export const BudggtHeroCard = DailyHeroCard;
