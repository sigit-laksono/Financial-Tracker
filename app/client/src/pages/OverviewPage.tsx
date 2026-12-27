import { type CSSProperties, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card as AstryxCard } from "@astryxdesign/core/Card";
import type { CycleMode } from "../../../shared/src/types";
import { api, ApiError, type DashboardDto, type DebtsDto, type WalletDto } from "../lib/api";
import { formatPeriodRangeLabel, formatRupiah, jakartaToday, shiftMonth } from "../lib/format";
import { ChevronLeftIcon, ChevronRightIcon } from "../components/Icons";
import { Badge, ProgressBar } from "../components/UI";
import { RecentTransactionsWidget } from "../components/RecentTransactionsWidget";
import { RecurringBillsModal } from "../components/RecurringBillsModal";
import { computeCycleBurden, CycleBurdenCard } from "../components/CycleBurdenCard";
import { budgetKeys } from "../lib/queryKeys";
import { usePrivacyMode } from "../lib/usePrivacyMode";

export function OverviewPage({
  data,
  debts,
  cycle: _cycle,
  period,
  onCycleChange: _onCycleChange,
  onPeriodChange,
  onPayInstallment,
  onPayCcCycle,
  onOpenTransactions,
  onOpenDebts,
  onOpenReconcile,
  onOpenReceiveSalary,
  onOpenBudget,
  onOpenGoals: _onOpenGoals,
  onOpenAssets,
  onReconcileWallet: _onReconcileWallet,
  onToast,
}: {
  data: DashboardDto;
  /** Kartu & Utang data for the Tagihan Jatuh Tempo card on the active cycle. */
  debts?: DebtsDto;
  cycle: CycleMode;
  period: string;
  onCycleChange: (cycle: CycleMode) => void;
  onPeriodChange: (period: string) => void;
  onPayInstallment: (installmentId: number) => void;
  onPayCcCycle: (cycleKey: string, installmentIds: number[], ccWalletId?: number) => void;
  onOpenTransactions: () => void;
  onOpenDebts: () => void;
  onOpenReconcile: () => void;
  onOpenReceiveSalary: () => void;
  onOpenBudget?: () => void;
  onOpenGoals?: () => void;
  onOpenAssets?: () => void;
  onReconcileWallet?: (wallet: WalletDto) => void;
  onToast?: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState(false);
  const { metrics, wallets, budgetAlerts, budgetBuckets } = data;
  const recurringBills = data.recurringBills ?? [];

  const { data: netWorthData } = useQuery({
    queryKey: ["net-worth-summary"],
    queryFn: () => api.getNetWorthSummary(),
  });

  const totalLiquidAssets = netWorthData?.totalLiquidAssets ?? metrics.totalLiquidCash ?? 0;
  const totalNonLiquidAssets =
    (netWorthData?.totalInvestmentAssets ?? 0) + (netWorthData?.totalFixedAssets ?? 0);
  const totalAssets = netWorthData?.totalAssets ?? totalLiquidAssets + totalNonLiquidAssets;
  const totalLiabilities = netWorthData?.totalLiabilities ?? metrics.ccLimitUsed ?? 0;
  const totalNetWorth = netWorthData?.totalNetWorth ?? totalAssets - totalLiabilities;

  const payRecurringMutation = useMutation({
    mutationFn: (ruleId: number) => api.payRecurringRule(ruleId, { period }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      onToast?.("Tagihan rutin berhasil dicatat sebagai pengeluaran");
    },
    onError: (err) => {
      onToast?.(err instanceof ApiError ? err.message : "Gagal mencatat pembayaran tagihan.");
    },
  });

  const liquidWallets = wallets.filter((w) => w.isActive && w.type !== "credit_card");
  const spendingWallets = liquidWallets.filter((w) => w.role !== "savings");

  const totalSpendable = metrics.totalSpendableCash ?? metrics.totalLiquidCash ?? 0;
  const totalSavings = metrics.totalSavingsCash ?? 0;
  const daysElapsed = metrics.daysElapsed ?? 1;
  const daysTotal = metrics.daysTotal ?? 30;
  const daysRemaining = Math.max(0, daysTotal - daysElapsed);

  const netCashflow = metrics.totalIncome - metrics.totalExpense;
  const isSurplus = netCashflow >= 0;
  const spendRatioPercent =
    metrics.totalIncome > 0
      ? Math.min(100, Math.round((metrics.totalExpense / metrics.totalIncome) * 100))
      : metrics.totalExpense > 0
        ? 100
        : 0;

  const showBurden = data.isCurrentPeriod && Boolean(debts);
  const today = jakartaToday();

  const cycleBurdenSummary = useMemo(
    () => (debts ? computeCycleBurden(debts, today, recurringBills) : null),
    [debts, today, recurringBills],
  );

  const cycleLabel =
    data.settings.gajianStartDay === 1
      ? "Siklus Kalender"
      : `Siklus Tgl ${data.settings.gajianStartDay}`;

  // Daily safe cash budget based on actual spendable cash across remaining days in cycle
  const daysLeftForAllowance = Math.max(1, daysRemaining);
  const dailySafeBudget =
    totalSpendable > 0 ? Math.floor(totalSpendable / daysLeftForAllowance) : 0;
  const spendableSharePercent =
    totalSpendable + totalSavings > 0
      ? Math.min(100, Math.max(8, Math.round((totalSpendable / (totalSpendable + totalSavings)) * 100)))
      : totalSpendable > 0
        ? 100
        : 8;

  const unpaidCycleTotal = cycleBurdenSummary?.cycleDebtBurden ?? 0;
  const unpaidCycleCount = cycleBurdenSummary?.cycleObligations.length ?? 0;
  const cashCoveragePercent =
    unpaidCycleTotal > 0
      ? Math.min(100, Math.max(8, Math.round((totalSpendable / unpaidCycleTotal) * 100)))
      : 100;
  const cashShortfall = unpaidCycleTotal - totalSpendable;

  // Compact cycle budget summary for bottom-right card
  const needsConfigured =
    (budgetBuckets?.needs.limit ?? 0) > 0 && budgetBuckets?.needs.status !== "unconfigured";
  const wantsConfigured =
    (budgetBuckets?.wants.limit ?? 0) > 0 && budgetBuckets?.wants.status !== "unconfigured";
  const savingsConfigured =
    (budgetBuckets?.savings.target ?? 0) > 0 && budgetBuckets?.savings.status !== "unconfigured";

  const totalBudgetLimit =
    (needsConfigured ? (budgetBuckets?.needs.limit ?? 0) : 0) +
    (wantsConfigured ? (budgetBuckets?.wants.limit ?? 0) : 0);
  const totalBudgetSpent =
    (needsConfigured ? (budgetBuckets?.needs.spent ?? 0) : 0) +
    (wantsConfigured ? (budgetBuckets?.wants.spent ?? 0) : 0);
  const budgetUsedPercent =
    totalBudgetLimit > 0 ? Math.round((totalBudgetSpent / totalBudgetLimit) * 100) : 0;
  const budgetRemaining = totalBudgetLimit - totalBudgetSpent;

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.3rem] sm:text-[1.45rem] 2xl:text-[1.65rem]";
    if (text.length >= 11) return "text-[1.45rem] sm:text-[1.6rem] 2xl:text-[1.8rem]";
    return "text-[1.65rem] sm:text-[1.85rem] 2xl:text-[2.05rem]";
  };

  const netCashflowText = `${isMasked ? "" : isSurplus ? "+" : "−"}${formatRupiah(Math.abs(netCashflow), isMasked)}`;
  const totalSpendableText = formatRupiah(totalSpendable, isMasked);
  const burdenOrExpenseText = showBurden
    ? formatRupiah(unpaidCycleTotal, isMasked)
    : formatRupiah(metrics.totalExpense, isMasked);
  const netWorthText = `${!isMasked && totalNetWorth < 0 ? "−" : ""}${formatRupiah(Math.abs(totalNetWorth), isMasked)}`;

  const topCategories = data.categoryTotals.slice(0, 4);

  return (
    <div className="space-y-5">
      {/* Editorial Hero Header + Single Cycle Indicator */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.35rem]">
            {isMasked ? (
              <>
                Ringkasan <span className="text-[var(--color-accent)]">keuangan.</span>
              </>
            ) : isSurplus ? (
              <>
                Keuanganmu <span className="text-[var(--color-accent)]">surplus.</span>
              </>
            ) : (
              <>
                Arus kas <span className="text-[var(--color-text-error)]">defisit.</span>
              </>
            )}
          </h1>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <div className="flex w-full items-center justify-between gap-1 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-1.5 py-1 sm:w-auto">
            <button
              type="button"
              onClick={() => onPeriodChange(shiftMonth(period, -1))}
              aria-label="Periode sebelumnya"
              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-[9px] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
            >
              <ChevronLeftIcon className="h-4 w-4" />
            </button>
            <span className="tabular-nums whitespace-nowrap px-2.5 text-xs font-bold text-[var(--foreground)] sm:text-sm">
              {formatPeriodRangeLabel(data.periodStart, data.periodEnd)}
            </span>
            <button
              type="button"
              onClick={() => onPeriodChange(shiftMonth(period, 1))}
              aria-label="Periode berikutnya"
              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-[9px] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
            >
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--card)] px-3 py-1 text-xs font-semibold text-[var(--foreground)]">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full bg-[var(--color-accent)]"
            />
            <span>
              {data.isCurrentPeriod
                ? `Sisa ${daysRemaining} hari · ${cycleLabel}`
                : `Arsip Siklus · ${cycleLabel}`}
            </span>
          </span>
        </div>
      </div>

      {/* Row 1: 4 High-Signal Bento KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Brand Green — Arus Kas Siklus */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-green-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[192px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-5 text-[var(--bento-green-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Arus Kas Siklus
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2.5 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              {isMasked ? "Privasi" : isSurplus ? "Surplus" : "Defisit"}
            </span>
          </div>

          <div className="my-3 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(netCashflowText)}`}
            >
              {netCashflowText}
            </p>
          </div>

          <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-green-muted)" }}>
            Masuk {formatRupiah(metrics.totalIncome, isMasked)} · Keluar{" "}
            {formatRupiah(metrics.totalExpense, isMasked)}
          </p>
        </div>

        {/* Card 2: Neutral Card — Kas Siap Pakai + Batas Aman Harian */}
        <div className="bento-card-lift flex min-h-[192px] flex-col justify-between rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-accent)]">
              Kas Siap Pakai
            </span>
            <button
              type="button"
              onClick={onOpenReconcile}
              className="text-xs font-bold text-[var(--muted-foreground)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline"
            >
              {spendingWallets.length} dompet
            </button>
          </div>

          <div className="my-3 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--foreground)] ${kpiSizeClass(totalSpendableText)}`}
            >
              {totalSpendableText}
            </p>
          </div>

          <div className="space-y-2">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
              <div
                className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500"
                style={{ width: `${spendableSharePercent}%` }}
              />
            </div>
            <p className="truncate text-xs font-medium text-[var(--muted-foreground)]">
              {data.isCurrentPeriod
                ? `Batas aman ≈ ${formatRupiah(dailySafeBudget, isMasked)} / hari`
                : totalSavings > 0
                  ? `Tabungan terpisah ${formatRupiah(totalSavings, isMasked)}`
                  : "Saldo dompet belanja aktif saat ini"}
            </p>
          </div>
        </div>

        {/* Card 3: Lavender — Sisa Tagihan Siklus + Kecukupan Kas */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-lavender-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[192px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-lavender-bg)] p-5 text-[var(--bento-lavender-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              {showBurden ? "Sisa Tagihan Siklus" : "Total Pengeluaran"}
            </span>
            {showBurden && (
              <span className="text-xs font-bold opacity-80">{unpaidCycleCount} tagihan</span>
            )}
          </div>

          <div className="my-3 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-lavender-fg)] ${kpiSizeClass(burdenOrExpenseText)}`}
            >
              {burdenOrExpenseText}
            </p>
          </div>

          <div className="space-y-2">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/15">
              <div
                className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500"
                style={{
                  width: `${showBurden ? cashCoveragePercent : Math.max(8, spendRatioPercent)}%`,
                }}
              />
            </div>
            <p
              className="truncate text-xs font-semibold"
              style={{ color: "var(--bento-lavender-muted)" }}
            >
              {showBurden
                ? unpaidCycleTotal === 0
                  ? "Semua tagihan siklus ini lunas"
                  : cashShortfall > 0
                    ? `Kurang ${formatRupiah(cashShortfall, isMasked)} dari kas siap pakai`
                    : `Kas mencukupi · sisa ${formatRupiah(totalSpendable - unpaidCycleTotal, isMasked)}`
                : `Pemasukan siklus ${formatRupiah(metrics.totalIncome, isMasked)}`}
            </p>
          </div>
        </div>

        {/* Card 4: Sky Blue — Kekayaan Bersih */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-sky-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[192px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-[var(--bento-sky-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Kekayaan Bersih
            </span>
            {onOpenAssets && (
              <button
                type="button"
                onClick={onOpenAssets}
                className="text-xs font-bold underline-offset-4 hover:underline"
              >
                Detail
              </button>
            )}
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(netWorthText)}`}
            >
              {netWorthText}
            </p>
          </div>

          <div className="space-y-1.5 text-xs font-bold">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#0b1c2c] text-[11px] font-bold text-white"
                >
                  ↑
                </span>
                <span style={{ color: "var(--bento-sky-muted)" }}>Aset</span>
              </span>
              <span className="tabular-nums font-mono">{formatRupiah(totalAssets, isMasked)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#0b1c2c] text-[11px] font-bold text-white"
                >
                  ↓
                </span>
                <span style={{ color: "var(--bento-sky-muted)" }}>Utang</span>
              </span>
              <span className="tabular-nums font-mono">
                {formatRupiah(totalLiabilities, isMasked)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Focused 3-Column Operational Bento Row (Zero Redundancy) */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        {/* Left: Unified Tagihan Jatuh Tempo (CC + Cicilan + Tagihan Rutin) or Top Categories on Archive */}
        <div className="lg:col-span-4">
          {showBurden && debts ? (
            <CycleBurdenCard
              data={debts}
              recurringBills={recurringBills}
              title="Tagihan Jatuh Tempo"
              subtitle={
                unpaidCycleCount > 0
                  ? `${unpaidCycleCount} kewajiban belum dibayar`
                  : "Tidak ada tunggakan di siklus ini"
              }
              maxItems={4}
              onPayInstallment={onPayInstallment}
              onPayCcCycle={onPayCcCycle}
              onPayRecurring={(ruleId) => payRecurringMutation.mutate(ruleId)}
              isPayingRecurring={payRecurringMutation.isPending}
              onOpenDebts={onOpenDebts}
            />
          ) : (
            <AstryxCard variant="default" padding={5} className="h-full">
              <div className="flex h-full flex-col justify-between gap-3">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                    <div>
                      <h2 className="text-base font-bold text-[var(--foreground)]">
                        Pos Pengeluaran Terbesar
                      </h2>
                      <span className="text-xs text-[var(--muted-foreground)]">
                        Rekap kategori di siklus ini
                      </span>
                    </div>
                  </div>

                  {topCategories.length === 0 ? (
                    <p className="pt-2 text-xs text-[var(--muted-foreground)]">
                      Belum ada pengeluaran tercatat pada periode ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {topCategories.map((cat) => (
                        <div
                          key={cat.category}
                          className="flex items-center justify-between gap-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-[var(--foreground)]">
                              {cat.category}
                            </p>
                            <p className="text-xs text-[var(--muted-foreground)]">
                              {cat.count} transaksi
                            </p>
                          </div>
                          <span className="tabular-nums font-mono text-sm font-bold text-[var(--foreground)]">
                            {formatRupiah(cat.total, isMasked)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs">
                  <span className="font-semibold text-[var(--muted-foreground)]">
                    Total pengeluaran
                  </span>
                  <strong className="tabular-nums font-mono text-sm font-extrabold text-[var(--foreground)]">
                    {formatRupiah(metrics.totalExpense, isMasked)}
                  </strong>
                </div>
              </div>
            </AstryxCard>
          )}
        </div>

        {/* Center: 4 Latest Transactions */}
        <div className="lg:col-span-5">
          <RecentTransactionsWidget
            transactions={data.transactions}
            onOpenTransactions={onOpenTransactions}
          />
        </div>

        {/* Right Stack: Contextual Quick Actions (Peach) + Compact Budget Status */}
        <div className="flex flex-col gap-4 lg:col-span-3">
          <div
            style={
              {
                "--color-text-primary": "var(--bento-peach-fg)",
              } as CSSProperties
            }
            className="bento-card-lift rounded-[var(--radius-container)] bg-[var(--bento-peach-bg)] p-5 text-[var(--bento-peach-fg)]"
          >
            <span className="block text-[11px] font-extrabold uppercase tracking-wider opacity-75">
              Aksi Cepat
            </span>
            <div className="mt-2.5 flex flex-col divide-y divide-black/10">
              {data.isCurrentPeriod && !metrics.salaryReceivedThisCycle && (
                <button
                  type="button"
                  onClick={onOpenReceiveSalary}
                  className="group flex min-h-[42px] items-center justify-between py-2 text-left text-base font-extrabold tracking-tight transition-opacity hover:opacity-75"
                >
                  <span>Catat Gajian</span>
                  <span
                    className="transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  >
                    →
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenReconcile}
                className="group flex min-h-[42px] items-center justify-between py-2 text-left text-base font-extrabold tracking-tight transition-opacity hover:opacity-75"
              >
                <span>{metrics.totalLiquidCash < 0 ? "Sesuaikan Saldo" : "Cocokkan Saldo"}</span>
                <span
                  className="transition-transform group-hover:translate-x-1"
                  aria-hidden="true"
                >
                  →
                </span>
              </button>

              <button
                type="button"
                onClick={() => setIsRecurringModalOpen(true)}
                className="group flex min-h-[42px] items-center justify-between py-2 text-left text-base font-extrabold tracking-tight transition-opacity hover:opacity-75"
              >
                <span>Tagihan Rutin</span>
                <span
                  className="transition-transform group-hover:translate-x-1"
                  aria-hidden="true"
                >
                  →
                </span>
              </button>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-5">
            {totalBudgetLimit > 0 ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Status Anggaran
                    </span>
                    {onOpenBudget && (
                      <button
                        type="button"
                        onClick={onOpenBudget}
                        className="text-xs font-bold text-[var(--primary)] underline-offset-4 hover:underline"
                      >
                        Detail
                      </button>
                    )}
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-mono text-2xl font-extrabold tracking-tight text-[var(--foreground)]">
                      {budgetUsedPercent}%
                    </p>
                    {budgetAlerts.length > 0 && (
                      <Badge tone={budgetUsedPercent > 100 ? "danger" : "highlight"}>
                        {budgetAlerts.length} pos rawan
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="mt-3 space-y-2">
                  <ProgressBar
                    value={Math.min(100, budgetUsedPercent)}
                    tone={
                      budgetUsedPercent > 100
                        ? "danger"
                        : budgetUsedPercent >= 80
                          ? "highlight"
                          : "primary"
                    }
                    label="Pemakaian anggaran siklus"
                  />
                  <p className="truncate text-xs font-medium text-[var(--muted-foreground)]">
                    {budgetRemaining >= 0
                      ? `Sisa pagu ${formatRupiah(budgetRemaining, isMasked)}`
                      : `Melebihi pagu ${formatRupiah(Math.abs(budgetRemaining), isMasked)}`}
                  </p>
                </div>
              </>
            ) : savingsConfigured && budgetBuckets ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Target Tabungan
                    </span>
                    {onOpenBudget && (
                      <button
                        type="button"
                        onClick={onOpenBudget}
                        className="text-xs font-bold text-[var(--primary)] underline-offset-4 hover:underline"
                      >
                        Detail
                      </button>
                    )}
                  </div>
                  <p className="font-mono text-2xl font-extrabold tracking-tight text-[var(--foreground)]">
                    {budgetBuckets.savings.percent}%
                  </p>
                </div>

                <div className="mt-3 space-y-2">
                  <ProgressBar
                    value={Math.min(100, budgetBuckets.savings.percent)}
                    tone="soft"
                    label="Progres target tabungan"
                  />
                  <p className="truncate text-xs font-medium text-[var(--muted-foreground)]">
                    {formatRupiah(budgetBuckets.savings.spent, isMasked)} dari{" "}
                    {formatRupiah(budgetBuckets.savings.target, isMasked)}
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <span className="block text-xs font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                    Status Anggaran
                  </span>
                  <p className="mt-1.5 text-lg font-extrabold tracking-tight text-[var(--foreground)]">
                    Belum diatur
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">
                    Tetapkan batas belanja kebutuhan &amp; keinginan siklus ini.
                  </p>
                </div>

                {onOpenBudget && (
                  <div className="mt-3 pt-1">
                    <button
                      type="button"
                      onClick={onOpenBudget}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--primary)] transition-colors hover:border-[var(--color-accent)]"
                    >
                      <span>Atur Anggaran</span>
                      <span aria-hidden="true">→</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <RecurringBillsModal
        open={isRecurringModalOpen}
        onClose={() => setIsRecurringModalOpen(false)}
        categories={data.categories}
        wallets={wallets}
        onToast={onToast}
      />
    </div>
  );
}
