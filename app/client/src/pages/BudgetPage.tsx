import { type CSSProperties, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { CategoryBucket } from "../../../shared/src/dtos";
import { RupiahInput } from "../components/AstryxInputs";
import {
  AlertIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EditIcon,
  PlusIcon,
  TrashIcon,
} from "../components/Icons";
import { Badge, Button, Card, ModalSheet, StateView } from "../components/UI";
import { api, ApiError, type BudgetCategorySummary, type CategoryDto } from "../lib/api";
import {
  formatMonthTitle,
  formatPeriodRangeLabel,
  formatRupiah,
  MAX_IDR_AMOUNT,
  parsePositiveInt,
  shiftMonth,
} from "../lib/format";
import { budgetKeys, dashboardKeys, goalKeys, transactionKeys } from "../lib/queryKeys";
import { usePrivacyMode } from "../lib/usePrivacyMode";

type BucketFilterTab = "all" | CategoryBucket;
type IncomeArchiveTab = "income" | "archived";

const BUCKET_SHORT_LABELS: Record<CategoryBucket, string> = {
  needs: "Kebutuhan",
  wants: "Keinginan",
  savings: "Tabungan",
};

const BUCKET_FULL_LABELS: Record<BucketFilterTab, string> = {
  all: "Semua Kelompok Anggaran",
  needs: "Kebutuhan Hidup (Needs)",
  wants: "Keinginan & Gaya Hidup (Wants)",
  savings: "Tabungan & Utang (Savings & Debt)",
};

const BUCKET_ACCENT_COLOR: Record<CategoryBucket, string> = {
  needs: "#38bdf8",
  wants: "#fb923c",
  savings: "#61a054",
};

const COLOR_PRESETS = [
  "#1b1b1b",
  "#009267",
  "#38bdf8",
  "#ff8a00",
  "#eab308",
  "#8b5cf6",
  "#ec4899",
  "#ef4444",
  "#64748b",
];

export function BudgetPage({
  period,
  onPeriodChange,
  onToast,
}: {
  period: string;
  onPeriodChange: (nextPeriod: string) => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();

  // Bucket filter & toggle for unconfigured Rp 0 categories (only used once budget is set)
  const [activeBucketTab, setActiveBucketTab] = useState<BucketFilterTab>("all");
  const [showZeroCategories, setShowZeroCategories] = useState(false);

  // Modal Category Add/Edit state
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<BudgetCategorySummary | null>(null);
  const [modalName, setModalName] = useState("");
  const [modalBucket, setModalBucket] = useState<CategoryBucket>("needs");
  const [modalColor, setModalColor] = useState("#1b1b1b");
  const [modalLimit, setModalLimit] = useState("");
  const [modalIsMandatory, setModalIsMandatory] = useState(false);
  const [modalError, setModalError] = useState("");

  // Delete category confirmation state
  const [deletingCategory, setDeletingCategory] = useState<BudgetCategorySummary | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Income & Archive Category Management Modal state
  const [incomeArchiveModalOpen, setIncomeArchiveModalOpen] = useState(false);
  const [incomeArchiveTab, setIncomeArchiveTab] = useState<IncomeArchiveTab>("income");
  const [newIncomeName, setNewIncomeName] = useState("");
  const [newIncomeError, setNewIncomeError] = useState("");
  const [editingIncomeId, setEditingIncomeId] = useState<number | null>(null);
  const [editingIncomeName, setEditingIncomeName] = useState("");
  const [confirmDeleteArchivedId, setConfirmDeleteArchivedId] = useState<number | null>(null);
  const [manageModalError, setManageModalError] = useState("");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: budgetKeys.summary(period),
    queryFn: () => api.getBudgetSummary(period),
  });

  const { data: categoriesData } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.getCategories(),
  });

  const allCategories = categoriesData?.categories ?? [];

  const categoryMandatoryMap = useMemo(() => {
    const map = new Map<number, boolean>();
    for (const cat of allCategories) {
      map.set(cat.id, cat.isMandatory);
    }
    return map;
  }, [allCategories]);

  const incomeCategories = useMemo(
    () => allCategories.filter((cat) => cat.type === "income" && !cat.isArchived),
    [allCategories],
  );

  const archivedCategories = useMemo(
    () => allCategories.filter((cat) => cat.isArchived),
    [allCategories],
  );

  const invalidateCategoryQueries = async () => {
    await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
    await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
    await queryClient.invalidateQueries({ queryKey: ["categories"] });
    await queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
    // Category rename/archive also rewrites transactions, splits and recurring rules on the server.
    await queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    await queryClient.invalidateQueries({ queryKey: ["recurring-rules"] });
    await queryClient.invalidateQueries({ queryKey: goalKeys.all });
  };

  const copyPreviousMutation = useMutation({
    mutationFn: () => api.copyPreviousBudgets(period),
    onSuccess: async (res) => {
      await invalidateCategoryQueries();
      if (res.copiedCount > 0) {
        onToast(`${res.copiedCount} budget kategori disalin dari siklus sebelumnya`);
      } else {
        onToast("Belum ada budget kategori di siklus sebelumnya");
      }
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menyalin budget siklus lalu.";
      onToast(msg);
    },
  });

  const createCategoryMutation = useMutation({
    mutationFn: async (payload: {
      name: string;
      bucket: CategoryBucket;
      color: string;
      isMandatory: boolean;
      budgetLimit?: number;
    }) => {
      return api.createCategory({
        name: payload.name,
        type: "expense",
        bucket: payload.bucket,
        color: payload.color,
        isMandatory: payload.isMandatory,
        budgetLimit: payload.budgetLimit,
        period,
      });
    },
    onSuccess: async (_, variables) => {
      await invalidateCategoryQueries();
      setCategoryModalOpen(false);
      onToast(`Kategori "${variables.name}" berhasil ditambahkan`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menambahkan kategori.";
      setModalError(msg);
      onToast(msg);
    },
  });

  const updateCategoryMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: number;
      payload: {
        name?: string;
        bucket?: CategoryBucket;
        color?: string;
        isMandatory?: boolean;
        budgetLimit?: number;
        period?: string;
      };
    }) => {
      return api.updateCategory(id, payload);
    },
    onSuccess: async () => {
      await invalidateCategoryQueries();
      setCategoryModalOpen(false);
      setEditingCategory(null);
      onToast("Kategori berhasil diperbarui");
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal memperbarui kategori.";
      setModalError(msg);
      onToast(msg);
    },
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: async (id: number) => {
      return api.deleteCategory(id);
    },
    onSuccess: async () => {
      await invalidateCategoryQueries();
      const deletedName = deletingCategory?.categoryName ?? "Kategori";
      closeDeleteDialog();
      onToast(`${deletedName} berhasil dihapus`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menghapus kategori.";
      closeDeleteDialog();
      onToast(msg);
    },
  });

  const createIncomeCategoryMutation = useMutation({
    mutationFn: async (name: string) => {
      return api.createCategory({
        name,
        type: "income",
        color: "#009267",
      });
    },
    onSuccess: async (_, name) => {
      await invalidateCategoryQueries();
      setNewIncomeName("");
      setNewIncomeError("");
      setManageModalError("");
      onToast(`Kategori pemasukan "${name}" berhasil ditambahkan`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menambahkan kategori pemasukan.";
      setNewIncomeError(msg);
      onToast(msg);
    },
  });

  const manageCategoryMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: number;
      payload: Parameters<typeof api.updateCategory>[1];
      successMessage: string;
    }) => {
      return api.updateCategory(id, payload);
    },
    onSuccess: async (_, variables) => {
      await invalidateCategoryQueries();
      setEditingIncomeId(null);
      setEditingIncomeName("");
      setManageModalError("");
      onToast(variables.successMessage);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal memperbarui kategori.";
      setManageModalError(msg);
      onToast(msg);
    },
  });

  const deleteArchivedCategoryMutation = useMutation({
    mutationFn: async ({ id }: { id: number; name: string }) => {
      return api.deleteCategory(id);
    },
    onSuccess: async (_, variables) => {
      await invalidateCategoryQueries();
      setConfirmDeleteArchivedId(null);
      setManageModalError("");
      onToast(`Kategori "${variables.name}" berhasil dihapus`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menghapus kategori.";
      setConfirmDeleteArchivedId(null);
      setManageModalError(msg);
      onToast(msg);
    },
  });

  if (isLoading) {
    return (
      <StateView
        kind="loading"
        title="Memuat data budgeting..."
        description="Menghitung total dana likuid dan alokasi anggaran siklus."
      />
    );
  }

  if (error || !data) {
    return (
      <StateView
        kind="error"
        title="Gagal memuat budgeting"
        description={error instanceof Error ? error.message : "Terjadi kesalahan saat memuat data."}
        actionLabel="Coba Lagi"
        onAction={() => refetch()}
      />
    );
  }

  const isCurrentPeriod = data.isCurrentPeriod ?? true;
  const baselineFund = data.totalLiquidCash ?? data.estimatedIncome;
  const { unallocated, needs, wants, savings } = data;
  const totalAllocated = needs.allocated + wants.allocated + savings.allocated;
  const totalSpent = needs.spent + wants.spent + savings.spent;
  const totalUsedPercent =
    totalAllocated > 0 ? Math.round((totalSpent / totalAllocated) * 100) : 0;
  const totalRemainingBudget = totalAllocated - totalSpent;

  const openIncomeArchiveModal = () => {
    setIncomeArchiveTab("income");
    setNewIncomeName("");
    setNewIncomeError("");
    setEditingIncomeId(null);
    setEditingIncomeName("");
    setConfirmDeleteArchivedId(null);
    setManageModalError("");
    setIncomeArchiveModalOpen(true);
  };

  const handleAddIncomeCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newIncomeName.trim();
    if (!trimmed) {
      setNewIncomeError("Nama kategori pemasukan wajib diisi.");
      return;
    }
    setNewIncomeError("");
    createIncomeCategoryMutation.mutate(trimmed);
  };

  const startEditIncomeCategory = (cat: CategoryDto) => {
    setEditingIncomeId(cat.id);
    setEditingIncomeName(cat.name);
    setManageModalError("");
  };

  const handleSaveIncomeEdit = (cat: CategoryDto) => {
    const trimmed = editingIncomeName.trim();
    if (!trimmed) {
      setManageModalError("Nama kategori tidak boleh kosong.");
      return;
    }
    manageCategoryMutation.mutate({
      id: cat.id,
      payload: { name: trimmed },
      successMessage: `Kategori "${trimmed}" berhasil diperbarui`,
    });
  };

  const openCreateModal = (bucket: CategoryBucket) => {
    setEditingCategory(null);
    setModalName("");
    setModalBucket(bucket);
    setModalColor(bucket === "needs" ? "#38bdf8" : bucket === "wants" ? "#ff8a00" : "#009267");
    setModalLimit("");
    setModalIsMandatory(false);
    setModalError("");
    setCategoryModalOpen(true);
  };

  const openEditModal = (cat: BudgetCategorySummary) => {
    setEditingCategory(cat);
    setModalName(cat.categoryName);
    setModalBucket(cat.bucket);
    setModalColor(cat.color || "#1b1b1b");
    setModalLimit(cat.budgetLimit > 0 ? cat.budgetLimit.toLocaleString("id-ID") : "");
    setModalIsMandatory(categoryMandatoryMap.get(cat.categoryId) ?? false);
    setModalError("");
    setCategoryModalOpen(true);
  };

  const handleSaveCategoryModal = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = modalName.trim();
    if (!trimmedName) {
      setModalError("Nama kategori wajib diisi.");
      return;
    }

    const limitAmount = modalLimit ? parsePositiveInt(modalLimit) : 0;
    if (limitAmount > MAX_IDR_AMOUNT) {
      setModalError(`Nominal pagu maksimal ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      return;
    }

    if (editingCategory) {
      updateCategoryMutation.mutate({
        id: editingCategory.categoryId,
        payload: {
          name: trimmedName,
          bucket: modalBucket,
          color: modalColor,
          isMandatory: modalIsMandatory,
          budgetLimit: limitAmount,
          period,
        },
      });
    } else {
      createCategoryMutation.mutate({
        name: trimmedName,
        bucket: modalBucket,
        color: modalColor,
        isMandatory: modalIsMandatory,
        budgetLimit: limitAmount,
      });
    }
  };

  const deleteTargetHasBudget = (deletingCategory?.budgetLimit ?? 0) > 0;
  const deleteTargetHasSpend = (deletingCategory?.actualSpent ?? 0) > 0;
  const deleteNameMatches =
    deleteConfirmText.trim().toLowerCase() ===
    (deletingCategory?.categoryName ?? "").trim().toLowerCase();
  const canConfirmDelete =
    deletingCategory !== null &&
    !deleteTargetHasSpend &&
    (!deleteTargetHasBudget || deleteNameMatches);
  const closeDeleteDialog = () => {
    setDeletingCategory(null);
    setDeleteConfirmText("");
  };

  const periodRangeLabel =
    data.periodStart && data.periodEnd
      ? formatPeriodRangeLabel(data.periodStart, data.periodEnd)
      : formatMonthTitle(period);

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.3rem] sm:text-[1.45rem] 2xl:text-[1.65rem]";
    if (text.length >= 11) return "text-[1.45rem] sm:text-[1.6rem] 2xl:text-[1.8rem]";
    return "text-[1.65rem] sm:text-[1.85rem] 2xl:text-[2.05rem]";
  };

  const allBudgetCategories = [
    ...needs.categories,
    ...wants.categories,
    ...savings.categories,
  ];

  const activeCategoryPool =
    activeBucketTab === "all"
      ? allBudgetCategories
      : activeBucketTab === "needs"
        ? needs.categories
        : activeBucketTab === "wants"
          ? wants.categories
          : savings.categories;

  const activeAllocated =
    activeBucketTab === "all"
      ? totalAllocated
      : activeBucketTab === "needs"
        ? needs.allocated
        : activeBucketTab === "wants"
          ? wants.allocated
          : savings.allocated;

  const activeSpent =
    activeBucketTab === "all"
      ? totalSpent
      : activeBucketTab === "needs"
        ? needs.spent
        : activeBucketTab === "wants"
          ? wants.spent
          : savings.spent;

  const sortedPool = [...activeCategoryPool].sort((a, b) => {
    const aConfigured = a.budgetLimit > 0 ? 1 : 0;
    const bConfigured = b.budgetLimit > 0 ? 1 : 0;
    if (aConfigured !== bConfigured) return bConfigured - aConfigured;
    if (b.actualSpent !== a.actualSpent) return b.actualSpent - a.actualSpent;
    return a.categoryName.localeCompare(b.categoryName, "id");
  });

  const configuredOrSpentCategories = sortedPool.filter(
    (c) => c.budgetLimit > 0 || c.actualSpent > 0,
  );
  const zeroCategories = sortedPool.filter((c) => c.budgetLimit === 0 && c.actualSpent === 0);

  // When no budget is configured yet for this scope, show all categories directly so the user can set limits right away.
  const autoExpandAll = activeAllocated === 0;
  const displayedCategories =
    autoExpandAll || showZeroCategories ? sortedPool : configuredOrSpentCategories;

  const totalBudgetText =
    totalAllocated > 0 ? formatRupiah(totalAllocated, isMasked) : "Belum Diatur";
  const needsBudgetText =
    needs.allocated > 0 ? formatRupiah(needs.allocated, isMasked) : "Belum Diatur";
  const wantsBudgetText =
    wants.allocated > 0 ? formatRupiah(wants.allocated, isMasked) : "Belum Diatur";
  const savingsBudgetText =
    savings.allocated > 0 ? formatRupiah(savings.allocated, isMasked) : "Belum Diatur";

  const needsUsedPct =
    needs.allocated > 0 ? Math.round((needs.spent / needs.allocated) * 100) : 0;
  const wantsUsedPct =
    wants.allocated > 0 ? Math.round((wants.spent / wants.allocated) * 100) : 0;
  const savingsUsedPct =
    savings.allocated > 0 ? Math.round((savings.spent / savings.allocated) * 100) : 0;

  const activeCardRing =
    "ring-2 ring-[var(--color-accent)] ring-offset-2 ring-offset-[var(--bento-canvas,var(--color-background-card))]";
  const activeGreenRing =
    "ring-2 ring-[var(--foreground)] ring-offset-2 ring-offset-[var(--bento-canvas,var(--color-background-card))]";

  return (
    <div className="space-y-6">
      {/* Clean Editorial Header: Title Left | Period Switcher + Primary CTA Right */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
            Anggaran <span className="text-[var(--color-accent)]">siklus.</span>
          </h1>
          {!isCurrentPeriod && (
            <p className="mt-1 text-xs font-semibold text-[var(--muted-foreground)]">
              Arsip siklus {formatMonthTitle(period)}
            </p>
          )}
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <div className="flex w-full items-center justify-between gap-1 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-1.5 py-1 sm:w-auto">
            <button
              type="button"
              onClick={() => onPeriodChange(shiftMonth(period, -1))}
              aria-label="Siklus sebelumnya"
              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-[9px] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
            >
              <ChevronLeftIcon className="h-4 w-4" />
            </button>
            <span className="tabular-nums whitespace-nowrap px-2.5 text-xs font-bold text-[var(--foreground)] sm:text-sm">
              {periodRangeLabel}
            </span>
            <button
              type="button"
              onClick={() => onPeriodChange(shiftMonth(period, 1))}
              aria-label="Siklus berikutnya"
              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-[9px] text-[var(--foreground)] transition-colors hover:bg-[var(--surface)]"
            >
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </div>

          <Button
            onClick={() => openCreateModal(activeBucketTab === "all" ? "needs" : activeBucketTab)}
            className="w-full shrink-0 justify-center gap-1.5 sm:w-auto"
          >
            <PlusIcon className="h-4 w-4" />
            <span>Tambah Kategori</span>
          </Button>
        </div>
      </div>

      {/* Row 1: 4 Interactive Bento Summary Cards (Double as Bucket Filter Tabs — Zero Duplicate Tab Bar) */}
      <div
        role="tablist"
        aria-label="Filter kelompok anggaran"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {/* Card 1 (Neutral): Total Anggaran Siklus */}
        <button
          type="button"
          role="tab"
          aria-selected={activeBucketTab === "all"}
          onClick={() => setActiveBucketTab("all")}
          className={`bento-card-lift flex min-h-[184px] flex-col justify-between rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-5 text-left transition-all ${
            activeBucketTab === "all" ? activeCardRing : "hover:border-[var(--color-border-emphasized)]"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-accent)]">
              Total Anggaran
            </span>
            <span className="text-xs font-bold text-[var(--muted-foreground)]">
              {totalAllocated > 0 ? `${totalUsedPercent}%` : `${allBudgetCategories.length} pos`}
            </span>
          </div>

          <div className="my-2 w-full overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--foreground)] ${kpiSizeClass(totalBudgetText)}`}
            >
              {totalBudgetText}
            </p>
          </div>

          <div className="w-full space-y-1.5">
            {totalAllocated > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    totalUsedPercent > 100
                      ? "bg-[var(--destructive)]"
                      : totalUsedPercent >= 80
                        ? "bg-[var(--color-warning)]"
                        : "bg-[var(--color-accent)]"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(totalSpent > 0 ? 6 : 0, totalUsedPercent))}%` }}
                />
              </div>
            )}
            <p className="truncate text-xs font-semibold text-[var(--muted-foreground)]">
              {totalAllocated > 0
                ? `Terpakai ${formatRupiah(totalSpent, isMasked)} · ${
                    totalRemainingBudget >= 0
                      ? `Sisa ${formatRupiah(totalRemainingBudget, isMasked)}`
                      : `Lebih ${formatRupiah(Math.abs(totalRemainingBudget), isMasked)}`
                  }`
                : `Terpakai ${formatRupiah(totalSpent, isMasked)} · Dana likuid ${formatRupiah(baselineFund, isMasked)}`}
            </p>
            {totalAllocated > 0 && (
              <p
                className={`truncate text-[11px] font-bold ${
                  !isMasked && unallocated < 0
                    ? "text-[var(--destructive)]"
                    : "text-[var(--muted-foreground)]"
                }`}
              >
                {unallocated >= 0
                  ? `Dana likuid ${formatRupiah(baselineFund, isMasked)} (belum alokasi ${formatRupiah(unallocated, isMasked)})`
                  : `Melebihi dana likuid sebesar ${formatRupiah(Math.abs(unallocated), isMasked)}`}
              </p>
            )}
          </div>
        </button>

        {/* Card 2 (Sky Blue): Kebutuhan (Needs) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeBucketTab === "needs"}
          onClick={() => setActiveBucketTab("needs")}
          style={
            {
              "--color-text-primary": "var(--bento-sky-fg)",
            } as CSSProperties
          }
          className={`bento-card-lift flex min-h-[184px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-left text-[var(--bento-sky-fg)] transition-all ${
            activeBucketTab === "needs" ? activeCardRing : ""
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Kebutuhan
            </span>
            <span className="text-xs font-bold opacity-80">
              {needs.allocated > 0 ? `${needsUsedPct}%` : `${needs.categories.length} pos`}
            </span>
          </div>

          <div className="my-2 w-full overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(needsBudgetText)}`}
            >
              {needsBudgetText}
            </p>
          </div>

          <div className="w-full space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-black/15">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  needsUsedPct > 100 ? "bg-[var(--destructive)]" : "bg-[var(--color-accent)]"
                }`}
                style={{
                  width: `${
                    needs.allocated > 0
                      ? Math.min(100, Math.max(needs.spent > 0 ? 6 : 0, needsUsedPct))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-sky-muted)" }}>
              Terpakai {formatRupiah(needs.spent, isMasked)}
              {needs.allocated > 0 &&
                (needs.allocated - needs.spent >= 0
                  ? ` · Sisa ${formatRupiah(needs.allocated - needs.spent, isMasked)}`
                  : ` · Lebih ${formatRupiah(needs.spent - needs.allocated, isMasked)}`)}
            </p>
          </div>
        </button>

        {/* Card 3 (Peach): Keinginan (Wants) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeBucketTab === "wants"}
          onClick={() => setActiveBucketTab("wants")}
          style={
            {
              "--color-text-primary": "var(--bento-peach-fg)",
            } as CSSProperties
          }
          className={`bento-card-lift flex min-h-[184px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-peach-bg)] p-5 text-left text-[var(--bento-peach-fg)] transition-all ${
            activeBucketTab === "wants" ? activeCardRing : ""
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Keinginan
            </span>
            <span className="text-xs font-bold opacity-80">
              {wants.allocated > 0 ? `${wantsUsedPct}%` : `${wants.categories.length} pos`}
            </span>
          </div>

          <div className="my-2 w-full overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-peach-fg)] ${kpiSizeClass(wantsBudgetText)}`}
            >
              {wantsBudgetText}
            </p>
          </div>

          <div className="w-full space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-black/15">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  wantsUsedPct > 100 ? "bg-[var(--destructive)]" : "bg-[var(--color-accent)]"
                }`}
                style={{
                  width: `${
                    wants.allocated > 0
                      ? Math.min(100, Math.max(wants.spent > 0 ? 6 : 0, wantsUsedPct))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-peach-muted)" }}>
              Terpakai {formatRupiah(wants.spent, isMasked)}
              {wants.allocated > 0 &&
                (wants.allocated - wants.spent >= 0
                  ? ` · Sisa ${formatRupiah(wants.allocated - wants.spent, isMasked)}`
                  : ` · Lebih ${formatRupiah(wants.spent - wants.allocated, isMasked)}`)}
            </p>
          </div>
        </button>

        {/* Card 4 (Green): Tabungan & Utang (Savings & Debt) */}
        <button
          type="button"
          role="tab"
          aria-selected={activeBucketTab === "savings"}
          onClick={() => setActiveBucketTab("savings")}
          style={
            {
              "--color-text-primary": "var(--bento-green-fg)",
            } as CSSProperties
          }
          className={`bento-card-lift flex min-h-[184px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-5 text-left text-[var(--bento-green-fg)] transition-all ${
            activeBucketTab === "savings" ? activeGreenRing : ""
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Tabungan &amp; Utang
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              {savings.allocated > 0 ? `${savingsUsedPct}%` : `${savings.categories.length} pos`}
            </span>
          </div>

          <div className="my-2 w-full overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(savingsBudgetText)}`}
            >
              {savingsBudgetText}
            </p>
          </div>

          <div className="w-full space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-black/20">
              <div
                className="h-full rounded-full bg-white/85 transition-all duration-500"
                style={{
                  width: `${
                    savings.allocated > 0
                      ? Math.min(100, Math.max(savings.spent > 0 ? 6 : 0, savingsUsedPct))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-green-muted)" }}>
              Terealisasi {formatRupiah(savings.spent, isMasked)}
              {savings.allocated > 0 && ` dari ${formatRupiah(savings.allocated, isMasked)}`}
            </p>
          </div>
        </button>
      </div>

      {/* Row 2: Compact Category Grid + Secondary Toolbar Actions */}
      <Card className="space-y-4 p-5">
        <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-extrabold text-[var(--foreground)]">
              {BUCKET_FULL_LABELS[activeBucketTab]}
            </h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              {activeAllocated > 0 ? (
                <>
                  Terpakai{" "}
                  <strong className="tabular-nums font-mono text-[var(--foreground)]">
                    {formatRupiah(activeSpent, isMasked)}
                  </strong>{" "}
                  dari{" "}
                  <strong className="tabular-nums font-mono text-[var(--foreground)]">
                    {formatRupiah(activeAllocated, isMasked)}
                  </strong>
                </>
              ) : (
                "Klik Atur Pagu pada kategori di bawah untuk mulai menentukan batas belanja siklus ini."
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={copyPreviousMutation.isPending}
              onClick={() => copyPreviousMutation.mutate()}
              title="Salin budget kategori dari siklus sebelumnya"
            >
              {copyPreviousMutation.isPending ? "Menyalin..." : "Salin Siklus Lalu"}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={openIncomeArchiveModal}
              className="gap-1.5"
            >
              <span>Pemasukan &amp; Arsip</span>
              {archivedCategories.length > 0 && (
                <Badge tone="neutral">{archivedCategories.length}</Badge>
              )}
            </Button>
          </div>
        </div>

        {sortedPool.length === 0 ? (
          <div className="space-y-3 rounded-[12px] border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-6 text-center">
            <p className="text-xs text-[var(--muted-foreground)]">
              Belum ada kategori pada kelompok ini.
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openCreateModal(activeBucketTab === "all" ? "needs" : activeBucketTab)}
              className="gap-1.5"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>Tambah Kategori</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {displayedCategories.map((c) => {
                const isMandatory = categoryMandatoryMap.get(c.categoryId) ?? false;
                const hasBudget = c.budgetLimit > 0;
                const accentFallback = BUCKET_ACCENT_COLOR[c.bucket] ?? "#61a054";
                const sharePercent =
                  activeSpent > 0 ? Math.round((c.actualSpent / activeSpent) * 100) : 0;
                const barColor =
                  c.status === "exceeded"
                    ? "var(--destructive)"
                    : c.status === "warning"
                      ? "#f59e0b"
                      : c.color || accentFallback;

                return (
                  <div
                    key={c.categoryId}
                    className="flex flex-col justify-between gap-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/65 p-3.5 transition-colors hover:border-[var(--color-border-emphasized)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: c.color || accentFallback }}
                          aria-hidden="true"
                        />
                        <strong className="truncate text-sm font-bold text-[var(--foreground)]">
                          {c.categoryName}
                        </strong>
                        {activeBucketTab === "all" && (
                          <Badge tone="neutral">{BUCKET_SHORT_LABELS[c.bucket]}</Badge>
                        )}
                        {isMandatory && <Badge tone="highlight">Wajib</Badge>}
                      </div>

                      {hasBudget ? (
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          title="Edit kategori dan pagu"
                          aria-label={`Edit kategori ${c.categoryName}`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
                        >
                          <EditIcon className="h-4 w-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="inline-flex h-8 shrink-0 items-center rounded-[9px] border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-semibold text-[var(--primary)] transition-colors hover:border-[var(--color-accent)]"
                        >
                          Atur Pagu
                        </button>
                      )}
                    </div>

                    {(hasBudget || c.actualSpent > 0) && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--card)]">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${hasBudget ? Math.min(100, c.percentUsed) : sharePercent}%`,
                            backgroundColor: hasBudget ? barColor : c.color || accentFallback,
                          }}
                        />
                      </div>
                    )}

                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="text-[var(--muted-foreground)]">
                        Terpakai{" "}
                        <strong className="tabular-nums font-mono text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(c.actualSpent, isMasked)}
                        </strong>
                      </span>

                      {hasBudget ? (
                        <span
                          className={`tabular-nums font-mono font-bold ${
                            c.remaining < 0
                              ? "text-[var(--destructive)]"
                              : "text-[var(--chart-income)]"
                          }`}
                        >
                          {c.remaining >= 0
                            ? `Sisa ${formatRupiah(c.remaining, isMasked)}`
                            : `Lebih ${formatRupiah(Math.abs(c.remaining), isMasked)}`}
                        </span>
                      ) : (
                        <span className="text-[var(--muted-foreground)]">Belum ada pagu</span>
                      )}
                    </div>

                    {hasBudget && (
                      <p className="text-[11px] text-[var(--muted-foreground)]">
                        Pagu {formatRupiah(c.budgetLimit, isMasked)} · {Math.round(c.percentUsed)}%
                        terpakai
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {!autoExpandAll && zeroCategories.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  aria-expanded={showZeroCategories}
                  onClick={() => setShowZeroCategories((v) => !v)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--primary)] transition-colors hover:border-[var(--color-accent)]"
                >
                  <span>
                    {showZeroCategories
                      ? `Sembunyikan kategori Rp 0 (${zeroCategories.length})`
                      : `Tampilkan ${zeroCategories.length} kategori belum diatur (Rp 0)`}
                  </span>
                  <span aria-hidden="true">{showZeroCategories ? "▲" : "▼"}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Modal Tambah / Edit Kategori */}
      <ModalSheet
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        title={editingCategory ? "Edit Kategori" : "Tambah Kategori Baru"}
        subtitle="Kelola pos pengeluaran sesuai kelompok variabel utama"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setCategoryModalOpen(false)}
              disabled={createCategoryMutation.isPending || updateCategoryMutation.isPending}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="budget-category-form"
              disabled={createCategoryMutation.isPending || updateCategoryMutation.isPending}
            >
              {editingCategory ? "Simpan Perubahan" : "Tambah Kategori"}
            </Button>
          </div>
        }
      >
        <form id="budget-category-form" onSubmit={handleSaveCategoryModal} className="space-y-4">
          {modalError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[10px] border border-[var(--destructive)] bg-[var(--destructive)]/10 p-3 text-xs text-[var(--destructive)]"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{modalError}</span>
            </div>
          )}

          <TextInput
            label="Nama Kategori"
            value={modalName}
            onChange={setModalName}
            placeholder="Contoh: Kopi, Gym, Asuransi"
            isRequired
            width="100%"
          />

          <Selector
            label="Kelompok Anggaran"
            value={modalBucket}
            onChange={(val) => {
              if (val) setModalBucket(val as CategoryBucket);
            }}
            width="100%"
            options={[
              { value: "needs", label: "Kebutuhan Hidup (Needs)" },
              { value: "wants", label: "Keinginan & Gaya Hidup (Wants)" },
              { value: "savings", label: "Tabungan & Utang (Savings & Debt)" },
            ]}
          />

          <RupiahInput
            label="Pagu Siklus Ini (Opsional)"
            description={`Batas belanja pada siklus ${periodRangeLabel} untuk kategori ini.`}
            value={modalLimit}
            onChange={setModalLimit}
            placeholder="0"
          />

          <CheckboxInput
            label="Tandai sebagai kategori wajib"
            description="Kategori rutin penting yang harus diprioritaskan setiap siklus."
            value={modalIsMandatory}
            onChange={setModalIsMandatory}
            width="100%"
          />

          <div className="space-y-2">
            <span className="block text-[length:var(--text-label-size,1rem)] font-[var(--text-label-weight,500)] leading-[var(--text-label-leading,1.5)] text-[var(--color-text-primary)]">
              Warna Penanda
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map((color) => {
                const isSelected = modalColor.toLowerCase() === color.toLowerCase();
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setModalColor(color)}
                    className={`h-7 w-7 rounded-full transition-transform ${
                      isSelected
                        ? "scale-110 ring-2 ring-[var(--color-accent)] ring-offset-2 ring-offset-[var(--card)]"
                        : "hover:scale-105"
                    }`}
                    style={{ backgroundColor: color }}
                    aria-label={`Pilih warna ${color}`}
                  />
                );
              })}
            </div>
          </div>

          {editingCategory && (
            <div className="border-t border-[var(--border)] pt-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setCategoryModalOpen(false);
                  setDeleteConfirmText("");
                  setDeletingCategory(editingCategory);
                }}
                className="w-full justify-center border-[var(--destructive)]/40 text-[var(--destructive)]!"
              >
                <TrashIcon className="h-4 w-4" />
                <span>Hapus Kategori Ini</span>
              </Button>
            </div>
          )}
        </form>
      </ModalSheet>

      {/* Modal Konfirmasi Hapus Kategori */}
      <ModalSheet
        open={deletingCategory !== null}
        onClose={closeDeleteDialog}
        title="Hapus Kategori?"
        subtitle={
          deletingCategory
            ? `Konfirmasi penghapusan kategori "${deletingCategory.categoryName}"`
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={closeDeleteDialog}>
              Batal
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteCategoryMutation.isPending || !canConfirmDelete}
              onClick={() => {
                if (deletingCategory && canConfirmDelete) {
                  deleteCategoryMutation.mutate(deletingCategory.categoryId);
                }
              }}
            >
              {deleteCategoryMutation.isPending ? "Menghapus..." : "Hapus Kategori"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {deleteTargetHasSpend ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] border border-[var(--destructive)] bg-[var(--destructive)]/10 p-3 text-xs text-[var(--destructive)]"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Kategori <strong>{deletingCategory?.categoryName}</strong> sudah punya transaksi
                dan tidak bisa dihapus. Pindahkan transaksinya ke kategori lain terlebih dahulu.
              </span>
            </div>
          ) : (
            <p className="text-sm text-[var(--foreground)]">
              Hapus kategori <strong>{deletingCategory?.categoryName}</strong>? Tindakan ini tidak
              bisa dibatalkan.
            </p>
          )}

          {deleteTargetHasBudget && !deleteTargetHasSpend && (
            <div className="space-y-1.5">
              <p className="text-xs text-[var(--muted-foreground)]">
                Budget kategori ini{" "}
                <strong className="text-[var(--foreground)]">
                  ({formatRupiah(deletingCategory?.budgetLimit ?? 0, isMasked)})
                </strong>{" "}
                ikut terhapus di semua siklus. Ketik nama kategori untuk melanjutkan.
              </p>
              <TextInput
                label="Ketik nama kategori untuk konfirmasi penghapusan"
                isLabelHidden
                value={deleteConfirmText}
                onChange={setDeleteConfirmText}
                placeholder={deletingCategory?.categoryName}
                autoComplete="off"
                autoCapitalize="off"
                hasAutoCorrect={false}
                hasSpellCheck={false}
                width="100%"
              />
            </div>
          )}
        </div>
      </ModalSheet>

      {/* Modal Kelola Kategori Pemasukan & Arsip */}
      <ModalSheet
        open={incomeArchiveModalOpen}
        onClose={() => setIncomeArchiveModalOpen(false)}
        title="Kelola Kategori Pemasukan & Arsip"
        subtitle="Tambah atau ubah kategori pemasukan, serta pulihkan kategori yang diarsipkan."
        size="lg"
        footer={
          <div className="flex items-center justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIncomeArchiveModalOpen(false)}
            >
              Tutup
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <SegmentedControl
            label="Kelola kategori pemasukan dan arsip"
            layout="fill"
            value={incomeArchiveTab}
            onChange={(val) => {
              setIncomeArchiveTab(val as "income" | "archived");
              setManageModalError("");
              setConfirmDeleteArchivedId(null);
              setEditingIncomeId(null);
            }}
          >
            <SegmentedControlItem
              value="income"
              label={`Pemasukan (${incomeCategories.length})`}
            />
            <SegmentedControlItem
              value="archived"
              label={`Diarsipkan (${archivedCategories.length})`}
            />
          </SegmentedControl>

          {manageModalError && (
            <Banner status="error" title={manageModalError} collapsible={false} />
          )}

          {incomeArchiveTab === "income" ? (
            <div className="space-y-4">
              {/* Form Singkat Tambah Kategori Pemasukan */}
              <form
                onSubmit={handleAddIncomeCategory}
                className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3.5"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <TextInput
                      label="Tambah Kategori Pemasukan Baru"
                      value={newIncomeName}
                      onChange={(val) => {
                        setNewIncomeName(val);
                        if (newIncomeError) setNewIncomeError("");
                      }}
                      placeholder="Contoh: Gaji, Bonus, Freelance, Dividen"
                      status={newIncomeError ? { type: "error", message: newIncomeError } : undefined}
                      width="100%"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={createIncomeCategoryMutation.isPending}
                    isLoading={createIncomeCategoryMutation.isPending}
                    className="gap-1.5 shrink-0"
                  >
                    <PlusIcon className="w-4 h-4" />
                    <span>Tambah</span>
                  </Button>
                </div>
              </form>

              {/* Daftar Kategori Pemasukan Aktif */}
              {incomeCategories.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-6 text-center text-xs text-[var(--muted-foreground)]">
                  Belum ada kategori pemasukan aktif.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden">
                  {incomeCategories.map((cat) => {
                    const isEditing = editingIncomeId === cat.id;
                    return (
                      <div key={cat.id} className="space-y-2.5 px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-3 w-3 rounded-full shrink-0"
                              style={{ backgroundColor: cat.color || "#009267" }}
                              aria-hidden="true"
                            />
                            <span className="text-sm font-bold text-[var(--foreground)] truncate">
                              {cat.name}
                            </span>
                            <Badge tone="soft" className="text-[10px]">
                              Masuk
                            </Badge>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <IconButton
                              label={`Edit kategori ${cat.name}`}
                              variant="secondary"
                              size="sm"
                              icon={<EditIcon className="w-4 h-4" />}
                              onClick={() =>
                                isEditing ? setEditingIncomeId(null) : startEditIncomeCategory(cat)
                              }
                            />
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={manageCategoryMutation.isPending}
                              onClick={() =>
                                manageCategoryMutation.mutate({
                                  id: cat.id,
                                  payload: { isArchived: true },
                                  successMessage: `Kategori "${cat.name}" diarsipkan`,
                                })
                              }
                            >
                              Arsipkan
                            </Button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2.5">
                            <div className="min-w-[160px] flex-1">
                              <TextInput
                                label={`Ubah nama kategori ${cat.name}`}
                                isLabelHidden
                                value={editingIncomeName}
                                onChange={setEditingIncomeName}
                                width="100%"
                                size="sm"
                              />
                            </div>
                            <Button
                              size="sm"
                              disabled={manageCategoryMutation.isPending}
                              onClick={() => handleSaveIncomeEdit(cat)}
                            >
                              Simpan
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setEditingIncomeId(null)}
                            >
                              Batal
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {archivedCategories.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-6 text-center text-xs text-[var(--muted-foreground)]">
                  Belum ada kategori yang diarsipkan.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden">
                  {archivedCategories.map((cat) => {
                    const isConfirmingDelete = confirmDeleteArchivedId === cat.id;
                    return (
                      <div key={cat.id} className="space-y-2.5 px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span
                              className="h-3 w-3 rounded-full shrink-0 opacity-60"
                              style={{ backgroundColor: cat.color || "#64748b" }}
                              aria-hidden="true"
                            />
                            <span className="text-sm font-semibold text-[var(--muted-foreground)] truncate">
                              {cat.name}
                            </span>
                            <Badge
                              tone={cat.type === "income" ? "soft" : "neutral"}
                              className="text-[10px]"
                            >
                              {cat.type === "income" ? "Masuk" : "Keluar"}
                            </Badge>
                            {cat.type === "expense" && cat.bucket && (
                              <Badge tone="info" className="text-[10px]">
                                {BUCKET_SHORT_LABELS[cat.bucket] ?? cat.bucket}
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={manageCategoryMutation.isPending}
                              onClick={() =>
                                manageCategoryMutation.mutate({
                                  id: cat.id,
                                  payload: { isArchived: false },
                                  successMessage: `Kategori "${cat.name}" berhasil dipulihkan`,
                                })
                              }
                              className="inline-flex min-h-[40px] items-center rounded-[10px] border border-[var(--control-border)] px-3 text-xs font-semibold text-[var(--primary)] hover:bg-[var(--surface)] transition-colors disabled:opacity-45"
                            >
                              Pulihkan
                            </button>
                            <button
                              type="button"
                              aria-label={`Hapus kategori ${cat.name}`}
                              title="Hapus permanen"
                              onClick={() =>
                                setConfirmDeleteArchivedId(isConfirmingDelete ? null : cat.id)
                              }
                              className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--control-border)] text-[var(--muted-foreground)] hover:bg-[var(--color-error-muted)]/40 hover:text-[var(--destructive)] transition-colors"
                            >
                              <TrashIcon className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {isConfirmingDelete && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--destructive)]/30 bg-[var(--destructive)]/5 px-3 py-2">
                            <span className="text-xs font-semibold text-[var(--foreground)]">
                              Hapus permanen kategori &ldquo;{cat.name}&rdquo;?
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="danger"
                                disabled={deleteArchivedCategoryMutation.isPending}
                                onClick={() =>
                                  deleteArchivedCategoryMutation.mutate({
                                    id: cat.id,
                                    name: cat.name,
                                  })
                                }
                                className="min-h-[36px] px-3 text-xs"
                              >
                                {deleteArchivedCategoryMutation.isPending
                                  ? "Menghapus..."
                                  : "Ya, Hapus"}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                onClick={() => setConfirmDeleteArchivedId(null)}
                                className="min-h-[36px] px-3 text-xs"
                              >
                                Batal
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </ModalSheet>
    </div>
  );
}
