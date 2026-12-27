import { Card } from "@astryxdesign/core/Card";
import { IconButton } from "@astryxdesign/core/IconButton";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { formatRupiah } from "../lib/format";
import { AssetIcon, EyeIcon, EyeOffIcon } from "./Icons";

export function NetWorthHeroCard({
  totalNetWorth,
  totalAssets,
  totalLiabilities,
  actions,
  showPrivacyToggle = false,
}: {
  totalNetWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  totalIncome?: number;
  totalExpense?: number;
  actions?: React.ReactNode;
  showPrivacyToggle?: boolean;
}) {
  const { isMasked, toggle } = usePrivacyMode();
  const isPositive = totalNetWorth >= 0;

  return (
    <Card variant="default" padding={5} className="h-full">
      <div className="flex h-full flex-col justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background-muted)] px-2.5 py-1 text-xs font-semibold text-[var(--color-text-primary)]">
              <AssetIcon className="w-3.5 h-3.5 text-[var(--color-text-secondary)]" />
              <span>Total Kekayaan Bersih</span>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2
                className={`tabular-nums font-mono text-3xl sm:text-4xl font-bold tracking-tight ${
                  isMasked || isPositive
                    ? "text-[var(--color-text-primary)]"
                    : "text-[var(--color-text-error)]"
                }`}
              >
                {!isMasked && !isPositive ? "−" : ""}
                {formatRupiah(Math.abs(totalNetWorth), isMasked)}
              </h2>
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

            <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
              Aset{" "}
              <strong className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
                {formatRupiah(totalAssets, isMasked)}
              </strong>{" "}
              · Utang{" "}
              <strong className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
                {formatRupiah(totalLiabilities, isMasked)}
              </strong>
            </p>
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
