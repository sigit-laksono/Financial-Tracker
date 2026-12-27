import { useMemo } from "react";
import { Card } from "@astryxdesign/core/Card";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import type { DashboardDto } from "../lib/api";
import { formatRupiah } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { Badge, Button } from "./UI";

export function BudgetBucketProgress({
  budgetBuckets,
  daysElapsed,
  daysTotal,
  onOpenBudget,
  onOpenGoals,
}: {
  budgetBuckets?: DashboardDto["budgetBuckets"];
  daysElapsed: number;
  daysTotal: number;
  onOpenBudget?: () => void;
  onOpenGoals?: () => void;
}) {
  const { isMasked } = usePrivacyMode();

  const progressPercent = useMemo(() => {
    if (!daysTotal) return 0;
    return Math.min(100, Math.round((daysElapsed / daysTotal) * 100));
  }, [daysElapsed, daysTotal]);

  const needs = budgetBuckets?.needs ?? {
    spent: 0,
    limit: 0,
    percent: 0,
    status: "unconfigured" as const,
  };
  const wants = budgetBuckets?.wants ?? {
    spent: 0,
    limit: 0,
    percent: 0,
    status: "unconfigured" as const,
  };
  const savings = budgetBuckets?.savings ?? {
    spent: 0,
    target: 0,
    percent: 0,
    status: "unconfigured" as const,
  };

  const isNeedsConfigured = (needs.limit ?? 0) > 0 && needs.status !== "unconfigured";
  const isWantsConfigured = (wants.limit ?? 0) > 0 && wants.status !== "unconfigured";
  const isSavingsConfigured = (savings.target ?? 0) > 0 && savings.status !== "unconfigured";
  const isAllUnconfigured = !isNeedsConfigured && !isWantsConfigured && !isSavingsConfigured;

  const getStatusBadge = (
    type: "needs" | "wants" | "savings",
    status: string,
    spent: number,
    isConfigured: boolean,
  ): { text: string; tone: "neutral" | "primary" | "soft" | "highlight" | "danger" } => {
    if (!isConfigured) return { text: "Belum diatur", tone: "neutral" };
    if (type === "savings") {
      if (status === "on_track" || spent > 0) {
        return { text: status === "on_track" ? "Sesuai rencana" : "Berjalan", tone: "soft" };
      }
      return { text: "Belum menabung", tone: "neutral" };
    }
    if (status === "exceeded") return { text: "Melebihi jatah", tone: "danger" };
    if (status === "warning") return { text: "Mendekati jatah", tone: "highlight" };
    return { text: "Masih aman", tone: "primary" };
  };

  const needsStatus = getStatusBadge("needs", needs.status, needs.spent, isNeedsConfigured);
  const wantsStatus = getStatusBadge("wants", wants.status, wants.spent, isWantsConfigured);
  const savingsStatus = getStatusBadge(
    "savings",
    savings.status,
    savings.spent,
    isSavingsConfigured,
  );

  const barVariant = (status: string) =>
    status === "exceeded" ? "error" : status === "warning" ? "warning" : "accent";

  return (
    <Card variant="default" padding={5}>
      <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-12">
        <div className="flex items-center gap-3.5 lg:col-span-4 lg:border-r lg:border-[var(--color-border)] lg:pr-4">
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
            <svg
              role="img"
              aria-label={`Hari ${daysElapsed} dari ${daysTotal}`}
              className="h-14 w-14 -rotate-90 transform"
              viewBox="0 0 36 36"
            >
              <path
                className="text-[var(--color-border-emphasized)]"
                strokeWidth="3.5"
                stroke="currentColor"
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
              <path
                className="text-[var(--color-accent)] transition-all duration-500 ease-out"
                strokeDasharray={`${progressPercent}, 100`}
                strokeWidth="3.5"
                strokeLinecap="round"
                stroke="currentColor"
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
            </svg>
            <div className="absolute text-center leading-none">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
                Hari
              </span>
              <strong className="tabular-nums font-mono text-sm font-bold text-[var(--color-text-primary)]">
                {daysElapsed}
              </strong>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Progres Pengeluaran
              </h2>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Sisa {Math.max(0, daysTotal - daysElapsed)} hari
              </p>
            </div>
            {onOpenBudget && !isAllUnconfigured && (
              <Button variant="ghost" size="sm" onClick={onOpenBudget}>
                Kelola
              </Button>
            )}
          </div>
        </div>

        <div className="lg:col-span-8">
          {isAllUnconfigured ? (
            <div className="flex flex-col gap-3 rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-[var(--color-text-primary)]">
                    Anggaran Siklus Belum Diatur
                  </p>
                  <Badge tone="info">Panduan Siklus</Badge>
                </div>
                <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                  Atur batas budget{" "}
                  <strong className="text-[var(--color-text-primary)]">Kebutuhan</strong>,{" "}
                  <strong className="text-[var(--color-text-primary)]">Keinginan</strong>, dan
                  target{" "}
                  <strong className="text-[var(--color-text-primary)]">Tabungan &amp; Utang</strong>{" "}
                  siklus ini.
                </p>
              </div>
              {onOpenBudget && (
                <Button variant="primary" size="sm" onClick={onOpenBudget} className="shrink-0">
                  Atur Anggaran
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold tracking-wide text-[var(--color-text-primary)]">
                      KEBUTUHAN
                    </span>
                    {isNeedsConfigured && <Badge tone={needsStatus.tone}>{needsStatus.text}</Badge>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isNeedsConfigured ? (
                      <>
                        <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                          {formatRupiah(needs.spent, isMasked)} /{" "}
                          {formatRupiah(needs.limit, isMasked)}
                        </span>
                        <span className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
                          {needs.percent}%
                        </span>
                      </>
                    ) : (
                      <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                        {formatRupiah(needs.spent, isMasked)}
                      </span>
                    )}
                  </div>
                </div>
                {isNeedsConfigured && (
                  <ProgressBar
                    label="Progres kebutuhan"
                    value={Math.min(100, needs.percent)}
                    max={100}
                    isLabelHidden
                    variant={barVariant(needs.status)}
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold tracking-wide text-[var(--color-text-primary)]">
                      KEINGINAN
                    </span>
                    {isWantsConfigured && <Badge tone={wantsStatus.tone}>{wantsStatus.text}</Badge>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isWantsConfigured ? (
                      <>
                        <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                          {formatRupiah(wants.spent, isMasked)} /{" "}
                          {formatRupiah(wants.limit, isMasked)}
                        </span>
                        <span className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
                          {wants.percent}%
                        </span>
                      </>
                    ) : (
                      <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                        {formatRupiah(wants.spent, isMasked)}
                      </span>
                    )}
                  </div>
                </div>
                {isWantsConfigured && (
                  <ProgressBar
                    label="Progres keinginan"
                    value={Math.min(100, wants.percent)}
                    max={100}
                    isLabelHidden
                    variant={barVariant(wants.status)}
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold tracking-wide text-[var(--color-text-primary)]">
                      TABUNGAN &amp; UTANG
                    </span>
                    {isSavingsConfigured && (
                      <Badge tone={savingsStatus.tone}>{savingsStatus.text}</Badge>
                    )}
                    {onOpenGoals && (
                      <Button variant="ghost" size="sm" onClick={onOpenGoals}>
                        Target
                      </Button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isSavingsConfigured ? (
                      <>
                        <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                          {formatRupiah(savings.spent, isMasked)} /{" "}
                          {formatRupiah(savings.target, isMasked)}
                        </span>
                        <span className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
                          {savings.percent}%
                        </span>
                      </>
                    ) : (
                      <span className="tabular-nums font-mono text-[11px] text-[var(--color-text-secondary)]">
                        {formatRupiah(savings.spent, isMasked)}
                      </span>
                    )}
                  </div>
                </div>
                {isSavingsConfigured ? (
                  <ProgressBar
                    label="Progres tabungan dan utang"
                    value={Math.min(100, savings.percent)}
                    max={100}
                    isLabelHidden
                    variant="success"
                  />
                ) : (
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Cicilan, utang &amp; tabungan yang dibayar siklus ini
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
