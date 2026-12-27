import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError, type DashboardDto, type TransactionDto } from "../lib/api";
import { CC_STATEMENT_FEE_NOTE } from "../../../shared/src/types";
import type { TransactionFiltersState } from "../lib/filters";
import { budgetKeys, goalKeys } from "../lib/queryKeys";
import {
  buildWeekSlices,
  formatDayHeader,
  formatPeriodRangeLabel,
  formatRupiah,
  formatShortDate,
  jakartaToday,
  shiftMonth,
} from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  EditIcon,
  SettingsIcon,
  SplitPayIcon,
  TransactionsIcon,
  TrashIcon,
} from "../components/Icons";
import { Badge, Button, Card, ModalSheet, StateView } from "../components/UI";

/** Auto-posted statement fees carry a boilerplate note that adds nothing to the row. */
function isAutoNote(tx: TransactionDto): boolean {
  return tx.source === "system" && tx.note === CC_STATEMENT_FEE_NOTE;
}

/**
 * Drops transfer admin-fee rows whose transfer is in the same list. The list shows
 * those fees as "+Admin" on the transfer row instead of as rows of their own.
 */
function withoutMergedTransferFees(rows: TransactionDto[]): TransactionDto[] {
  const transferGroupIds = new Set(
    rows.filter((t) => t.type === "transfer" && t.transferGroupId).map((t) => t.transferGroupId),
  );
  return rows.filter(
    (tx) =>
      !(
        tx.type === "expense" &&
        tx.category === "Biaya Bank" &&
        tx.transferGroupId &&
        transferGroupIds.has(tx.transferGroupId)
      ),
  );
}

function rowInflow(t: TransactionDto): number {
  if (t.type === "income" || t.type === "debt_collection" || t.type === "loan_disbursement") {
    return t.amount;
  }
  if (t.type === "adjustment" && t.amount > 0) {
    return t.amount;
  }
  return 0;
}

/** Money out on a row: expenses (minus converted installments), settlements, disbursements, and transfer admin fees. */
function rowOutflow(t: TransactionDto): number {
  if (t.type === "expense" && !t.isConvertedToInstallment) return t.amount;
  if (t.type === "settlement" || t.type === "debt_disbursement") return t.amount;
  if (t.type === "transfer") return t.linkedFeeTransaction?.amount ?? 0;
  if (t.type === "adjustment" && t.amount < 0) return Math.abs(t.amount);
  return 0;
}

function dayOutflow(rows: TransactionDto[]): number {
  let total = 0;
  for (const t of rows) {
    total += rowOutflow(t);
  }
  return total;
}

export function TransactionsPage({
  data,
  period,
  filters,
  onFiltersChange,
  onPeriodChange,
  onEditTransaction,
  onSplitPay,
  onAddTransaction,
  onOpenBudget: _onOpenBudget,
  onToast,
}: {
  data: DashboardDto;
  period: string;
  filters: TransactionFiltersState;
  onFiltersChange: (next: TransactionFiltersState) => void;
  onPeriodChange: (nextPeriod: string) => void;
  onEditTransaction: (tx: TransactionDto) => void;
  onSplitPay: (tx: TransactionDto) => void;
  onAddTransaction: () => void;
  onOpenBudget: () => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const weeks = useMemo(
    () => buildWeekSlices(data.periodStart, data.periodEnd),
    [data.periodStart, data.periodEnd],
  );
  const today = jakartaToday();
  const currentRunningWeekIndex = useMemo(() => {
    const match = weeks.find((w) => today >= w.start && today <= w.end);
    return match ? match.index : null;
  }, [weeks, today]);

  const resolvedWeekChoice = filters.weekChoice === "auto" ? "all" : filters.weekChoice;

  const periodTransactions = useMemo(
    () => withoutMergedTransferFees(data.transactions),
    [data.transactions],
  );

  const weekCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const w of weeks) {
      counts[w.index] = 0;
    }
    for (const tx of periodTransactions) {
      for (const w of weeks) {
        if (tx.transactionDate >= w.start && tx.transactionDate <= w.end) {
          counts[w.index] = (counts[w.index] ?? 0) + 1;
          break;
        }
      }
    }
    return counts;
  }, [periodTransactions, weeks]);

  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<number | null>(null);

  // Mobile Filter Sheet state
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [draftWeek, setDraftWeek] = useState<number | "all">(resolvedWeekChoice);
  const [draftWallet, setDraftWallet] = useState(filters.walletFilter);
  const [draftType, setDraftType] = useState(filters.typeFilter);
  const [draftCategory, setDraftCategory] = useState(filters.categoryFilter);

  // Desktop View Switcher & Bulk Selection state
  const [viewMode, setViewMode] = useState<"card" | "table">("card");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);

  const selectionResetKey = `${period}|${filters.weekChoice}|${filters.walletFilter}|${filters.typeFilter}|${filters.categoryFilter}|${filters.search}`;
  const prevSelectionResetKeyRef = useRef(selectionResetKey);
  useEffect(() => {
    if (prevSelectionResetKeyRef.current !== selectionResetKey) {
      prevSelectionResetKeyRef.current = selectionResetKey;
      setSelectedIds([]);
    }
  }, [selectionResetKey]);

  const deleteTxMutation = useMutation({
    mutationFn: (id: number) => api.deleteTransaction(id),
    onSuccess: async (_, deletedId) => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: goalKeys.all });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summary() });
      setConfirmDeleteTxId(null);
      setSelectedIds((prev) => prev.filter((id) => id !== deletedId));
      onToast("Transaksi dihapus");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal menghapus transaksi.");
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      let successCount = 0;
      let failedCount = 0;
      for (const id of ids) {
        try {
          await api.deleteTransaction(id);
          successCount += 1;
        } catch {
          failedCount += 1;
        }
      }
      if (successCount === 0 && failedCount > 0) {
        throw new Error("Gagal menghapus transaksi terpilih.");
      }
      return { successCount, failedCount };
    },
    onSuccess: async ({ successCount, failedCount }) => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: goalKeys.all });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summary() });
      setBulkDeleteConfirmOpen(false);
      setSelectedIds([]);
      onToast(
        failedCount > 0
          ? `${successCount} transaksi dihapus, ${failedCount} gagal`
          : `${successCount} transaksi berhasil dihapus`,
      );
    },
    onError: (err) => {
      setBulkDeleteConfirmOpen(false);
      onToast(err instanceof Error ? err.message : "Gagal menghapus transaksi massal.");
    },
  });

  const activeWeek =
    resolvedWeekChoice === "all"
      ? null
      : (weeks.find((w) => w.index === resolvedWeekChoice) ?? null);

  const filterCategoryOptions = useMemo(() => {
    const names = new Set<string>();
    for (const c of data.categories) names.add(c.name);
    for (const tx of data.transactions) names.add(tx.category);
    return [...names].sort((a, b) => a.localeCompare(b, "id"));
  }, [data.categories, data.transactions]);

  const filterStart = activeWeek ? activeWeek.start : data.periodStart;
  const filterEnd = activeWeek ? activeWeek.end : data.periodEnd;

  const txListQuery = useInfiniteQuery({
    queryKey: [
      "transactions",
      filterStart,
      filterEnd,
      filters.walletFilter,
      filters.typeFilter,
      filters.categoryFilter,
      filters.search.trim(),
    ],
    initialPageParam: undefined as { cursorDate: string; cursorId: number } | undefined,
    queryFn: ({ pageParam }) =>
      api.getTransactions({
        start: filterStart,
        end: filterEnd,
        walletId: filters.walletFilter !== "all" ? Number(filters.walletFilter) : undefined,
        type: filters.typeFilter,
        category: filters.categoryFilter,
        search: filters.search,
        limit: 50,
        cursorDate: pageParam?.cursorDate,
        cursorId: pageParam?.cursorId,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const loadedTransactions = useMemo(
    () =>
      txListQuery.data?.pages
        .flatMap((page) => page?.items ?? [])
        .filter((tx): tx is TransactionDto => Boolean(tx?.transactionDate)) ?? [],
    [txListQuery.data],
  );
  const filteredTransactions = useMemo(
    () =>
      filters.typeFilter === "all"
        ? withoutMergedTransferFees(loadedTransactions)
        : loadedTransactions,
    [loadedTransactions, filters.typeFilter],
  );
  // The server count includes the admin-fee rows merged into their transfers above.
  const mergedFeeCount = loadedTransactions.length - filteredTransactions.length;
  const totalFilteredCount = txListQuery.data
    ? Math.max(0, (txListQuery.data.pages[0]?.totalCount ?? loadedTransactions.length) - mergedFeeCount)
    : periodTransactions.length;

  const groupedByDay = useMemo(() => {
    const map = new Map<string, TransactionDto[]>();
    for (const tx of filteredTransactions) {
      const list = map.get(tx.transactionDate) ?? [];
      list.push(tx);
      map.set(tx.transactionDate, list);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [filteredTransactions]);

  const activeModalFilterCount =
    (resolvedWeekChoice !== "all" ? 1 : 0) +
    (filters.walletFilter !== "all" ? 1 : 0) +
    (filters.typeFilter !== "all" ? 1 : 0) +
    (filters.categoryFilter !== "all" ? 1 : 0);

  const hasActiveFilter =
    activeModalFilterCount > 0 || filters.search.trim().length > 0;

  const resetFilters = () => {
    onFiltersChange({
      ...filters,
      weekChoice: "all",
      walletFilter: "all",
      typeFilter: "all",
      categoryFilter: "all",
      search: "",
    });
  };

  const openFilterSheet = () => {
    setDraftWeek(resolvedWeekChoice);
    setDraftWallet(filters.walletFilter);
    setDraftType(filters.typeFilter);
    setDraftCategory(filters.categoryFilter);
    setFilterSheetOpen(true);
  };

  // Contextual summary totals (reactive to active filters, exact server metrics when unfiltered)
  const summaryStats = useMemo(() => {
    if (!hasActiveFilter) {
      const inflow = data.metrics.totalIncome;
      const outflow = data.metrics.totalExpense;
      return {
        inflow,
        outflow,
        net: inflow - outflow,
        transferVolume: data.metrics.totalTransfer ?? 0,
        isPartial: false,
      };
    }

    let inflow = 0;
    let outflow = 0;
    let transferVolume = 0;
    for (const tx of filteredTransactions) {
      inflow += rowInflow(tx);
      outflow += rowOutflow(tx);
      if (tx.type === "transfer") {
        transferVolume += tx.amount;
      }
    }
    return {
      inflow,
      outflow,
      net: inflow - outflow,
      transferVolume,
      isPartial: Boolean(txListQuery.hasNextPage),
    };
  }, [
    hasActiveFilter,
    data.metrics.totalIncome,
    data.metrics.totalExpense,
    data.metrics.totalTransfer,
    filteredTransactions,
    txListQuery.hasNextPage,
  ]);

  const countBadgeText = summaryStats.isPartial
    ? `${filteredTransactions.length} dari ${totalFilteredCount} transaksi`
    : `${totalFilteredCount} transaksi`;

  const weekOptions = useMemo(
    () => [
      { value: "all", label: `Semua Minggu (${periodTransactions.length})` },
      ...weeks.map((w) => {
        const isRunning = currentRunningWeekIndex === w.index;
        const count = weekCounts[w.index] ?? 0;
        return {
          value: String(w.index),
          label: `${w.label} (${count})${isRunning ? " · Berjalan" : ""}`,
        };
      }),
    ],
    [periodTransactions.length, weeks, currentRunningWeekIndex, weekCounts],
  );

  const walletOptions = useMemo(
    () => [
      { value: "all", label: "Semua Dompet" },
      ...data.wallets.map((w) => ({ value: String(w.id), label: w.name })),
    ],
    [data.wallets],
  );

  const typeOptions = useMemo(
    () => [
      { value: "all", label: "Semua Tipe" },
      { value: "expense", label: "Pengeluaran" },
      { value: "income", label: "Pemasukan" },
      { value: "transfer", label: "Transfer" },
      { value: "settlement", label: "Pembayaran Tagihan" },
      { value: "debt_collection", label: "Penerimaan Piutang" },
      { value: "loan_disbursement", label: "Pencairan Pinjaman" },
      { value: "debt_disbursement", label: "Pemberian Pinjaman" },
      { value: "adjustment", label: "Penyesuaian Saldo" },
    ],
    [],
  );

  const categoryOptions = useMemo(
    () => [
      { value: "all", label: "Semua Kategori" },
      ...filterCategoryOptions.map((catName) => ({ value: catName, label: catName })),
    ],
    [filterCategoryOptions],
  );

  const visibleTxIds = useMemo(() => filteredTransactions.map((t) => t.id), [filteredTransactions]);
  const selectedVisibleCount = useMemo(
    () => selectedIds.filter((id) => visibleTxIds.includes(id)).length,
    [selectedIds, visibleTxIds],
  );
  const allVisibleSelected =
    visibleTxIds.length > 0 && selectedVisibleCount === visibleTxIds.length;

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleTxIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleTxIds])]);
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const isTransferFilterOnly = filters.typeFilter === "transfer";

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.35rem] sm:text-[1.5rem] 2xl:text-[1.7rem]";
    if (text.length >= 11) return "text-[1.5rem] sm:text-[1.65rem] 2xl:text-[1.85rem]";
    return "text-[1.7rem] sm:text-[1.9rem] 2xl:text-[2.1rem]";
  };

  const inflowText = `${!isMasked && summaryStats.inflow > 0 ? "+" : ""}${formatRupiah(summaryStats.inflow, isMasked)}`;
  const outflowText = `${!isMasked && summaryStats.outflow > 0 ? "−" : ""}${formatRupiah(summaryStats.outflow, isMasked)}`;
  const netOrTransferText = isTransferFilterOnly
    ? formatRupiah(summaryStats.transferVolume, isMasked)
    : `${isMasked || summaryStats.net === 0 ? "" : summaryStats.net > 0 ? "+" : "−"}${formatRupiah(Math.abs(summaryStats.net), isMasked)}`;

  return (
    <div className="space-y-5">
      {/* Header + Period Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
            Mutasi <span className="text-[var(--color-accent)]">transaksi.</span>
          </h1>
        </div>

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
      </div>

      {/* Contextual Summary Row (3 Vibrant Bento Color-Block KPI Cards — Reactive to Active Filter) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Green: Pemasukan */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-green-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[156px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-5 text-[var(--bento-green-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              {hasActiveFilter ? "Masuk (Filter)" : "Pemasukan"}
            </span>
            <span
              aria-hidden="true"
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              ↓ Masuk
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(inflowText)}`}
            >
              {inflowText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-green-muted)" }}
          >
            {hasActiveFilter ? "Total dana masuk sesuai filter" : "Total arus masuk periode ini"}
          </p>
        </div>

        {/* Peach: Pengeluaran */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-peach-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[156px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-peach-bg)] p-5 text-[var(--bento-peach-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              {hasActiveFilter ? "Keluar (Filter)" : "Pengeluaran"}
            </span>
            <span
              aria-hidden="true"
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "rgba(45, 19, 5, 0.12)" }}
            >
              ↑ Keluar
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-peach-fg)] ${kpiSizeClass(outflowText)}`}
            >
              {outflowText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-peach-muted)" }}
          >
            {hasActiveFilter ? "Total dana keluar sesuai filter" : "Total arus keluar periode ini"}
          </p>
        </div>

        {/* Sky Blue: Selisih Bersih / Volume Transfer */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-sky-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[156px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-[var(--bento-sky-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              {isTransferFilterOnly
                ? "Volume Transfer"
                : hasActiveFilter
                  ? "Selisih Filter"
                  : "Selisih Bersih"}
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: "rgba(11, 33, 53, 0.12)" }}
            >
              {countBadgeText}
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(netOrTransferText)}`}
            >
              {netOrTransferText}
            </p>
          </div>

          <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-sky-muted)" }}>
            {isTransferFilterOnly
              ? "Total mutasi pindah antar dompet"
              : isMasked
                ? "Selisih arus kas periode ini"
                : summaryStats.net > 0
                  ? "Arus kas surplus pada hasil ini"
                  : summaryStats.net < 0
                    ? "Arus kas defisit pada hasil ini"
                    : "Arus kas seimbang"}
          </p>
        </div>
      </div>

      {/* Unified Single-Layer Filter & View Toolbar (No Double-Frame Background) */}
      <div className="sticky top-[53px] z-20 rounded-[12px] border border-[var(--border)] bg-[var(--card)] p-2.5 md:top-2">
        {/* Mobile & Tablet Compact Row (< 1024px) */}
        <div className="flex items-center gap-2 lg:hidden">
          <div className="min-w-0 flex-1">
            <TextInput
              type="search"
              label="Cari merchant atau catatan"
              isLabelHidden
              value={filters.search}
              onChange={(val) => onFiltersChange({ ...filters, search: val })}
              placeholder="Cari merchant atau catatan..."
              hasClear
              width="100%"
            />
          </div>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-8 shrink-0 items-center rounded-[9px] px-2.5 text-xs font-semibold text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              Reset
            </button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={openFilterSheet}
            aria-label="Buka filter transaksi"
            className="shrink-0 gap-1.5"
          >
            <SettingsIcon className="h-4 w-4" />
            <span>Filter</span>
            {activeModalFilterCount > 0 && <Badge tone="primary">{activeModalFilterCount}</Badge>}
          </Button>
        </div>

        {/* Desktop Unified Toolbar (>= 1024px) */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:items-center lg:gap-2 xl:flex">
          <div className="lg:col-span-5 xl:min-w-[180px] xl:flex-[1.35]">
            <TextInput
              type="search"
              label="Cari merchant atau catatan"
              isLabelHidden
              value={filters.search}
              onChange={(val) => onFiltersChange({ ...filters, search: val })}
              placeholder="Cari merchant / catatan..."
              hasClear
              width="100%"
            />
          </div>

          <div className="lg:col-span-3 xl:min-w-[145px] xl:flex-1">
            <Selector
              label="Filter minggu"
              isLabelHidden
              value={resolvedWeekChoice === "all" ? "all" : String(resolvedWeekChoice)}
              onChange={(val) =>
                onFiltersChange({
                  ...filters,
                  weekChoice: !val || val === "all" ? "all" : Number(val),
                })
              }
              width="100%"
              options={weekOptions}
            />
          </div>

          <div className="lg:col-span-4 xl:min-w-[135px] xl:flex-1">
            <Selector
              label="Filter dompet"
              isLabelHidden
              value={filters.walletFilter}
              onChange={(val) => onFiltersChange({ ...filters, walletFilter: val ?? "all" })}
              width="100%"
              options={walletOptions}
            />
          </div>

          <div className="lg:col-span-4 xl:min-w-[135px] xl:flex-1">
            <Selector
              label="Filter tipe transaksi"
              isLabelHidden
              value={filters.typeFilter}
              onChange={(val) => onFiltersChange({ ...filters, typeFilter: val ?? "all" })}
              width="100%"
              options={typeOptions}
            />
          </div>

          <div className="lg:col-span-4 xl:min-w-[140px] xl:flex-1">
            <Selector
              label="Filter kategori"
              isLabelHidden
              value={filters.categoryFilter}
              onChange={(val) => onFiltersChange({ ...filters, categoryFilter: val ?? "all" })}
              width="100%"
              options={categoryOptions}
            />
          </div>

          <div className="flex items-center justify-end gap-2 lg:col-span-4 xl:shrink-0">
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-8 items-center rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-bold text-[var(--foreground)] transition-colors hover:border-[var(--color-border-emphasized)]"
              >
                Reset
              </button>
            )}

            <fieldset className="m-0 inline-flex items-center rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-0.5">
              <legend className="sr-only">Mode tampilan daftar transaksi</legend>
              <button
                type="button"
                onClick={() => setViewMode("card")}
                aria-pressed={viewMode === "card"}
                className={`h-7 rounded-[8px] px-2.5 text-xs font-bold transition-colors ${
                  viewMode === "card"
                    ? "bg-[var(--primary-solid)] text-[var(--primary-solid-foreground)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
              >
                Kartu
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                aria-pressed={viewMode === "table"}
                className={`h-7 rounded-[8px] px-2.5 text-xs font-bold transition-colors ${
                  viewMode === "table"
                    ? "bg-[var(--primary-solid)] text-[var(--primary-solid-foreground)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
              >
                Tabel
              </button>
            </fieldset>
          </div>
        </div>
      </div>

      {/* Transaction List */}
      {data.transactions.length === 0 ? (
        <StateView
          kind="empty"
          icon={<TransactionsIcon className="h-6 w-6" />}
          title="Belum Ada Transaksi di Periode Ini"
          description="Catat pengeluaran, pemasukan, atau transfer pertama Anda untuk periode ini."
          actionLabel="Catat Transaksi Pertama"
          onAction={onAddTransaction}
        />
      ) : txListQuery.isPending ? (
        <StateView
          kind="loading"
          title="Memuat daftar transaksi..."
          description="Mengambil mutasi sesuai filter periode."
        />
      ) : txListQuery.error ? (
        <StateView
          kind="error"
          title="Gagal memuat daftar transaksi"
          description={
            txListQuery.error instanceof Error
              ? txListQuery.error.message
              : "Terjadi kendala saat mengambil daftar transaksi."
          }
          actionLabel="Coba Lagi"
          onAction={() => txListQuery.refetch()}
        />
      ) : groupedByDay.length === 0 ? (
        <StateView
          kind={!hasActiveFilter ? "empty" : "filtered-empty"}
          icon={<TransactionsIcon className="h-6 w-6" />}
          title={
            !hasActiveFilter
              ? "Belum Ada Transaksi di Periode Ini"
              : resolvedWeekChoice !== "all" && activeModalFilterCount === 1 && !filters.search.trim()
                ? `Belum ada transaksi di ${weeks.find((w) => w.index === resolvedWeekChoice)?.label ?? "minggu ini"}`
                : "Tidak ada transaksi yang cocok dengan filter"
          }
          description={
            !hasActiveFilter
              ? "Mulai catat transaksi pertama Anda untuk memantau mutasi di siklus ini."
              : "Ubah kata kunci pencarian atau reset filter untuk menampilkan semua mutasi."
          }
          actionLabel={!hasActiveFilter ? "Catat Transaksi Pertama" : "Reset Filter"}
          onAction={!hasActiveFilter ? onAddTransaction : resetFilters}
        />
      ) : (
        <div className="space-y-3">
          {/* Contextual Bulk Selection Bar (only appears when rows are checked in Table Mode) */}
          {selectedIds.length > 0 && (
            <div className="hidden items-center justify-between gap-2 rounded-[14px] border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3.5 py-2 md:flex">
              <span className="tabular-nums text-xs font-bold text-[var(--foreground)]">
                {selectedIds.length} transaksi dipilih
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setBulkDeleteConfirmOpen(true)}
                  disabled={bulkDeleteMutation.isPending}
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  <span>Hapus Terpilih ({selectedIds.length})</span>
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>
                  Batal Pilih
                </Button>
              </div>
            </div>
          )}

          {/* Desktop Compact Table Mode */}
          {viewMode === "table" && (
            <div className="hidden md:block">
              <Card className="overflow-hidden p-0">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                        <th className="w-10 px-3 py-3 text-center">
                          <CheckboxInput
                            label="Pilih semua transaksi yang tampil"
                            isLabelHidden
                            value={allVisibleSelected}
                            onChange={() => toggleSelectAll()}
                            size="sm"
                          />
                        </th>
                        <th className="whitespace-nowrap px-3 py-3">Tanggal</th>
                        <th className="px-3 py-3">Merchant / Catatan</th>
                        <th className="whitespace-nowrap px-3 py-3">Kategori</th>
                        <th className="whitespace-nowrap px-3 py-3">Dompet</th>
                        <th className="whitespace-nowrap px-3 py-3">Status</th>
                        <th className="whitespace-nowrap px-3 py-3 text-right">Nominal</th>
                        <th className="whitespace-nowrap px-3 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filteredTransactions.map((tx) => {
                        const isEditable =
                          tx.type === "expense" || tx.type === "income" || tx.type === "transfer";
                        const canSplitPay =
                          tx.walletType === "credit_card" &&
                          tx.type === "expense" &&
                          !tx.isConvertedToInstallment;
                        const isChecked = selectedIds.includes(tx.id);
                        const titleText =
                          tx.type === "transfer" && tx.toWalletName
                            ? `${tx.walletName} → ${tx.toWalletName}`
                            : tx.merchant;
                        const isInflow =
                          tx.type === "income" ||
                          tx.type === "debt_collection" ||
                          tx.type === "loan_disbursement";
                        const amountDisplay = isMasked
                          ? formatRupiah(tx.amount, true)
                          : isInflow
                            ? `+${formatRupiah(tx.amount)}`
                            : tx.type === "adjustment"
                              ? tx.amount >= 0
                                ? `+${formatRupiah(tx.amount)}`
                                : formatRupiah(tx.amount)
                              : formatRupiah(tx.amount);
                        const amountColor = isMasked
                          ? "text-[var(--foreground)]"
                          : isInflow
                            ? "text-[var(--chart-income)]"
                            : "text-[var(--foreground)]";

                        return (
                          <tr
                            key={tx.id}
                            className={`transition-colors hover:bg-[var(--surface)]/60 ${
                              isChecked ? "bg-[var(--primary)]/5" : ""
                            }`}
                          >
                            <td className="px-3 py-2.5 text-center">
                              <CheckboxInput
                                label={`Pilih transaksi ${titleText}`}
                                isLabelHidden
                                value={isChecked}
                                onChange={() => toggleSelectOne(tx.id)}
                                size="sm"
                              />
                            </td>
                            <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-xs font-medium text-[var(--muted-foreground)]">
                              {formatShortDate(tx.transactionDate)}
                            </td>
                            <td className="max-w-[280px] px-3 py-2.5">
                              <div className="truncate font-bold text-[var(--foreground)]">
                                {titleText}
                              </div>
                              {tx.note && !isAutoNote(tx) && (
                                <p className="truncate text-xs text-[var(--muted-foreground)]">
                                  {tx.note}
                                </p>
                              )}
                              {tx.splits && tx.splits.length > 0 && (
                                <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                                  Split: {tx.splits.map((s) => s.category).join(", ")}
                                </p>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-[var(--foreground)]">
                              {tx.type === "transfer" ? "Transfer" : tx.category}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <Badge tone="neutral">{tx.walletName}</Badge>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1">
                                {tx.type === "transfer" && tx.toWalletName && (
                                  <Badge tone="primary" className="whitespace-nowrap">
                                    Transfer
                                  </Badge>
                                )}
                                {tx.type === "settlement" && (
                                  <Badge tone="soft" className="whitespace-nowrap">
                                    Pembayaran Tagihan
                                  </Badge>
                                )}
                                {tx.type === "adjustment" && (
                                  <Badge tone="neutral" className="whitespace-nowrap">
                                    Penyesuaian
                                  </Badge>
                                )}
                                {tx.isUnbilledCc && (
                                  <Badge tone="highlight" className="whitespace-nowrap">
                                    Belum Dicetak
                                  </Badge>
                                )}
                                {tx.isConvertedToInstallment && (
                                  <Badge tone="soft" className="whitespace-nowrap">
                                    Sudah Jadi Cicilan
                                  </Badge>
                                )}
                                {tx.splits && tx.splits.length > 0 && (
                                  <Badge tone="primary" className="whitespace-nowrap">
                                    Split ({tx.splits.length})
                                  </Badge>
                                )}
                                {tx.type !== "transfer" &&
                                  tx.type !== "settlement" &&
                                  tx.type !== "adjustment" &&
                                  !tx.isUnbilledCc &&
                                  !tx.isConvertedToInstallment &&
                                  !(tx.splits && tx.splits.length > 0) && (
                                    <span className="text-xs text-[var(--muted-foreground)]">
                                      —
                                    </span>
                                  )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right">
                              <div className={`tabular-nums font-bold ${amountColor}`}>
                                {amountDisplay}
                              </div>
                              {tx.type === "transfer" && tx.linkedFeeTransaction && (
                                <div className="tabular-nums text-[11px] text-[var(--muted-foreground)]">
                                  +Admin {formatRupiah(tx.linkedFeeTransaction.amount, isMasked)}
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                {canSplitPay && (
                                  <button
                                    type="button"
                                    onClick={() => onSplitPay(tx)}
                                    aria-label={`Ubah ${tx.merchant} jadi cicilan bulanan`}
                                    title="Ubah Jadi Cicilan"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
                                  >
                                    <SplitPayIcon className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {isEditable && (
                                  <button
                                    type="button"
                                    onClick={() => onEditTransaction(tx)}
                                    aria-label={`Edit ${tx.merchant}`}
                                    title="Edit"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
                                  >
                                    <EditIcon className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTxId(tx.id)}
                                  aria-label={`Hapus ${tx.merchant}`}
                                  title="Hapus transaksi"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border)] text-[var(--destructive)] transition-colors hover:bg-[var(--surface)]"
                                >
                                  <TrashIcon className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {/* Day-Grouped Card View (Mobile & Desktop Default) */}
          <div className={viewMode === "table" ? "space-y-3.5 md:hidden" : "space-y-3.5"}>
            {groupedByDay.map(([day, rows]) => {
              const dayExpense = dayOutflow(rows);

              return (
                <Card key={day} className="overflow-hidden p-0">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs font-bold">
                    <span className="uppercase tracking-wide text-[var(--muted-foreground)]">
                      {formatDayHeader(day)}
                    </span>
                    {dayExpense > 0 && (
                      <span className="tabular-nums font-mono text-[var(--muted-foreground)]">
                        {isMasked ? formatRupiah(dayExpense, true) : `−${formatRupiah(dayExpense)}`}
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-[var(--border)]">
                    {rows.map((tx) => {
                      const isIncome = tx.type === "income";
                      const isInflow =
                        isIncome ||
                        tx.type === "debt_collection" ||
                        tx.type === "loan_disbursement";
                      const isTransfer = tx.type === "transfer";
                      const isAdjustment = tx.type === "adjustment";
                      const isEditable = isIncome || isTransfer || tx.type === "expense";
                      const canSplitPay =
                        tx.walletType === "credit_card" &&
                        tx.type === "expense" &&
                        !tx.isConvertedToInstallment;
                      const isSplit = Boolean(tx.splits && tx.splits.length > 0);
                      const adminFee = isTransfer ? (tx.linkedFeeTransaction?.amount ?? 0) : 0;

                      const iconSymbol = isInflow
                        ? "↓"
                        : isTransfer
                          ? "⇄"
                          : isAdjustment
                            ? "±"
                            : "↑";
                      const iconClass = isMasked
                        ? "bg-[var(--surface)] text-[var(--muted-foreground)] border border-[var(--border)]"
                        : isInflow
                          ? "bg-[var(--chart-income)]/15 text-[var(--chart-income)]"
                          : isTransfer
                            ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                            : isAdjustment
                              ? "bg-[var(--surface)] text-[var(--muted-foreground)] border border-[var(--border)]"
                              : "bg-[var(--destructive)]/15 text-[var(--destructive)]";

                      const transferRoute = `${tx.walletName} → ${tx.toWalletName}`;
                      const titleText =
                        isTransfer && tx.toWalletName
                          ? tx.merchant &&
                            tx.merchant !== `Transfer ke ${tx.toWalletName}` &&
                            tx.merchant !== transferRoute
                            ? tx.merchant
                            : transferRoute
                          : tx.merchant || tx.category;

                      const subText = isTransfer
                        ? tx.toWalletName && titleText !== transferRoute
                          ? `Transfer · ${transferRoute}`
                          : "Transfer"
                        : `${tx.category} · ${tx.walletName}`;
                      const visibleNote = isAutoNote(tx) ? null : tx.note;

                      const amountText = isMasked
                        ? formatRupiah(tx.amount, true)
                        : isInflow
                          ? `+${formatRupiah(tx.amount)}`
                          : isTransfer
                            ? formatRupiah(tx.amount)
                            : isAdjustment
                              ? tx.amount > 0
                                ? `+${formatRupiah(tx.amount)}`
                                : formatRupiah(tx.amount)
                              : `−${formatRupiah(tx.amount)}`;

                      const amountColor = isMasked
                        ? "text-[var(--muted-foreground)]"
                        : isInflow
                          ? "text-[var(--chart-income)]"
                          : isTransfer || isAdjustment
                            ? "text-[var(--foreground)]"
                            : "text-[var(--destructive)]";

                      const rowCore = (
                        <>
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <div
                              aria-hidden="true"
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-sm font-bold ${iconClass}`}
                            >
                              {iconSymbol}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                                {titleText}
                              </p>
                              <div className="flex min-w-0 items-center gap-1.5">
                                <p className="truncate text-xs text-[var(--muted-foreground)]">
                                  {subText}
                                </p>
                                {isSplit && (
                                  <span className="shrink-0 rounded bg-[var(--primary)]/10 px-1.5 py-0.5 text-[10px] font-bold text-[var(--primary)]">
                                    Split ({tx.splits?.length})
                                  </span>
                                )}
                                {tx.isConvertedToInstallment && (
                                  <span className="shrink-0 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted-foreground)]">
                                    Cicilan
                                  </span>
                                )}
                              </div>
                              {visibleNote && (
                                <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                                  {visibleNote}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            <p
                              className={`tabular-nums font-mono text-sm font-bold whitespace-nowrap ${amountColor}`}
                            >
                              {amountText}
                            </p>
                            {adminFee > 0 && (
                              <p className="tabular-nums whitespace-nowrap text-[10px] font-medium text-[var(--muted-foreground)]">
                                +Admin {formatRupiah(adminFee, isMasked)}
                              </p>
                            )}
                          </div>
                        </>
                      );

                      return (
                        <div
                          key={tx.id}
                          className="px-3.5 py-2 transition-colors hover:bg-[var(--surface)]/60 sm:px-4"
                        >
                          <div className="flex min-h-[44px] items-center gap-2.5">
                            {isEditable ? (
                              <button
                                type="button"
                                onClick={() => onEditTransaction(tx)}
                                aria-label={`Edit transaksi ${titleText}`}
                                className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-3 rounded-[10px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
                              >
                                {rowCore}
                              </button>
                            ) : (
                              <div className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-3">
                                {rowCore}
                              </div>
                            )}

                            {/* Quiet Inline Row Actions (Accessible Directly Without Switching to Table Mode) */}
                            <div className="flex shrink-0 items-center gap-1 border-l border-[var(--border)] pl-2">
                              {canSplitPay && (
                                <button
                                  type="button"
                                  onClick={() => onSplitPay(tx)}
                                  aria-label={`Ubah ${titleText} jadi cicilan bulanan`}
                                  title="Ubah Jadi Cicilan"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                                >
                                  <SplitPayIcon className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {isEditable && (
                                <button
                                  type="button"
                                  onClick={() => onEditTransaction(tx)}
                                  aria-label={`Edit ${titleText}`}
                                  title="Edit"
                                  className="hidden h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)] sm:inline-flex"
                                >
                                  <EditIcon className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTxId(tx.id)}
                                aria-label={`Hapus ${titleText}`}
                                title="Hapus transaksi"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--destructive)]"
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>

          {txListQuery.hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                disabled={txListQuery.isFetchingNextPage}
                onClick={() => txListQuery.fetchNextPage()}
              >
                {txListQuery.isFetchingNextPage ? "Memuat..." : "Muat Lebih Banyak"}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Mobile Filter ModalSheet (< 1024px) */}
      <ModalSheet
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="Filter Transaksi"
        subtitle="Saring daftar mutasi berdasarkan minggu, dompet, tipe, atau kategori."
        footer={
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setDraftWeek("all");
                setDraftWallet("all");
                setDraftType("all");
                setDraftCategory("all");
                onFiltersChange({
                  ...filters,
                  weekChoice: "all",
                  walletFilter: "all",
                  typeFilter: "all",
                  categoryFilter: "all",
                });
                setFilterSheetOpen(false);
              }}
            >
              Reset Filter
            </Button>
            <Button
              onClick={() => {
                onFiltersChange({
                  ...filters,
                  weekChoice: draftWeek,
                  walletFilter: draftWallet,
                  typeFilter: draftType,
                  categoryFilter: draftCategory,
                });
                setFilterSheetOpen(false);
              }}
            >
              Terapkan
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Selector
            label="Periode Minggu"
            value={draftWeek === "all" ? "all" : String(draftWeek)}
            onChange={(val) => setDraftWeek(!val || val === "all" ? "all" : Number(val))}
            width="100%"
            options={weekOptions}
          />

          <Selector
            label="Dompet"
            value={draftWallet}
            onChange={(val) => setDraftWallet(val ?? "all")}
            width="100%"
            options={walletOptions}
          />

          <Selector
            label="Tipe Transaksi"
            value={draftType}
            onChange={(val) => setDraftType(val ?? "all")}
            width="100%"
            options={typeOptions}
          />

          <Selector
            label="Kategori"
            value={draftCategory}
            onChange={(val) => setDraftCategory(val ?? "all")}
            width="100%"
            options={categoryOptions}
          />
        </div>
      </ModalSheet>

      {/* Single Row Delete Confirmation Modal (Shared Across Card & Table Views) */}
      <ModalSheet
        open={confirmDeleteTxId !== null}
        onClose={() => setConfirmDeleteTxId(null)}
        title="Hapus Transaksi?"
        subtitle="Tindakan ini akan menghapus mutasi yang dipilih dan menghitung ulang saldo dompet."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setConfirmDeleteTxId(null)}
              disabled={deleteTxMutation.isPending}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={deleteTxMutation.isPending}
              onClick={() => {
                if (confirmDeleteTxId !== null) {
                  deleteTxMutation.mutate(confirmDeleteTxId);
                }
              }}
            >
              {deleteTxMutation.isPending ? "Menghapus..." : "Ya, Hapus"}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-[var(--foreground)]">
          Apakah Anda yakin ingin menghapus transaksi ini secara permanen?
        </p>
      </ModalSheet>

      {/* Bulk Delete Confirmation Modal */}
      <ModalSheet
        open={bulkDeleteConfirmOpen}
        onClose={() => setBulkDeleteConfirmOpen(false)}
        title={`Hapus ${selectedIds.length} Transaksi Terpilih?`}
        subtitle="Penghapusan massal akan memproses setiap transaksi terpilih secara berurutan."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setBulkDeleteConfirmOpen(false)}
              disabled={bulkDeleteMutation.isPending}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={bulkDeleteMutation.isPending || selectedIds.length === 0}
              onClick={() => bulkDeleteMutation.mutate(selectedIds)}
            >
              {bulkDeleteMutation.isPending
                ? "Menghapus..."
                : `Ya, Hapus ${selectedIds.length} Transaksi`}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-[var(--foreground)]">
          Apakah Anda yakin ingin menghapus <strong>{selectedIds.length}</strong> transaksi yang
          dipilih? Saldo dompet dan progres anggaran akan otomatis disesuaikan.
        </p>
      </ModalSheet>
    </div>
  );
}
