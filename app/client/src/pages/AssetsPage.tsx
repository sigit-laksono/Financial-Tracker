import { type CSSProperties, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { RupiahInput } from "../components/AstryxInputs";
import { api, ApiError, type AssetCategory, type AssetDto, type AssetType } from "../lib/api";
import { MAX_IDR_AMOUNT, formatRupiah, parsePositiveInt } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { EditIcon, PlusIcon, TrashIcon } from "../components/Icons";
import { Badge, Button, Card, ModalSheet, StateView } from "../components/UI";

const ASSET_TYPE_META: Record<AssetType, { label: string; code: string }> = {
  gold: { label: "Emas & Logam Mulia", code: "EMAS" },
  stocks: { label: "Saham (IDX / Global)", code: "SAHM" },
  mutual_fund: { label: "Reksadana", code: "RDN" },
  crypto: { label: "Kripto", code: "KRP" },
  bonds: { label: "Obligasi & SBN", code: "SBN" },
  property: { label: "Tanah & Properti", code: "PROP" },
  vehicle: { label: "Kendaraan Bermotor", code: "VHCL" },
  electronics: { label: "Gadget & Elektronik", code: "ELEC" },
  other: { label: "Aset Lainnya", code: "ASET" },
};

export function AssetsPage({ onToast }: { onToast: (msg: string) => void }) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();

  // Modal Create / Edit Asset State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AssetDto | null>(null);
  const [formName, setFormName] = useState("");
  const [formCategory, setFormCategory] = useState<AssetCategory>("investment");
  const [formType, setFormType] = useState<AssetType>("stocks");
  const [formValuation, setFormValuation] = useState("");
  const [formCost, setFormCost] = useState("");
  const [formNotes, setFormNotes] = useState("");
  const [formError, setFormError] = useState("");

  // Quick Valuation Update Modal State
  const [valuationModalAsset, setValuationModalAsset] = useState<AssetDto | null>(null);
  const [quickValuationInput, setQuickValuationInput] = useState("");
  const [quickValuationError, setQuickValuationError] = useState("");

  // Delete Confirmation State
  const [deletingAsset, setDeletingAsset] = useState<AssetDto | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["net-worth-summary"],
    queryFn: () => api.getNetWorthSummary(),
  });

  const createAssetMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      category: AssetCategory;
      type: AssetType;
      valuationAmount: number;
      acquisitionCost?: number | null;
      notes?: string | null;
    }) => api.createAsset(payload),
    onSuccess: async (_, variables) => {
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      setModalOpen(false);
      onToast(`Aset "${variables.name}" berhasil ditambahkan`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menyimpan aset.";
      setFormError(msg);
      onToast(msg);
    },
  });

  const updateAssetMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: {
        name?: string;
        category?: AssetCategory;
        type?: AssetType;
        valuationAmount?: number;
        acquisitionCost?: number | null;
        notes?: string | null;
      };
    }) => api.updateAsset(id, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      setModalOpen(false);
      setValuationModalAsset(null);
      setEditingAsset(null);
      onToast("Data aset berhasil diperbarui");
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal memperbarui aset.";
      setFormError(msg);
      setQuickValuationError(msg);
      onToast(msg);
    },
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (id: number) => api.deleteAsset(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      const name = deletingAsset?.name ?? "Aset";
      setDeletingAsset(null);
      onToast(`${name} berhasil dihapus`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menghapus aset.";
      setDeletingAsset(null);
      onToast(msg);
    },
  });

  if (isLoading) {
    return (
      <StateView
        kind="loading"
        title="Menghitung kekayaan bersih..."
        description="Mengagregasikan saldo kas, valuasi investasi, aset fisik, dan kewajiban utang."
      />
    );
  }

  if (error || !data) {
    return (
      <StateView
        kind="error"
        title="Gagal memuat kekayaan bersih"
        description={error instanceof Error ? error.message : "Terjadi kesalahan saat memuat data."}
        actionLabel="Coba Lagi"
        onAction={() => refetch()}
      />
    );
  }

  const {
    totalNetWorth,
    totalLiquidAssets,
    totalInvestmentAssets,
    totalFixedAssets,
    totalAssets,
    totalLiabilities,
    debtToAssetRatio,
    financialStage,
    breakdown,
  } = data;

  // Proportional Aset vs Utang split (always 0–100%, never breaks on extreme ratios)
  const balanceTotal = totalAssets + totalLiabilities;
  const assetSharePercent =
    balanceTotal > 0 ? Math.max(0, Math.min(100, Math.round((totalAssets / balanceTotal) * 100))) : 0;
  const isRatioInfinite = debtToAssetRatio == null;
  const ratioTextClass = isMasked
    ? "text-[var(--bento-sky-muted)]"
    : isRatioInfinite || debtToAssetRatio > 50
      ? "text-[#b3261e]"
      : debtToAssetRatio > 35
        ? "text-[#8a5a00]"
        : "text-[#1f6b24]";

  // Investment unrealized P/L summary (only assets that have an acquisition cost)
  const gainLossAssets = breakdown.investments.filter((a) => a.unrealizedGainLoss != null);
  const totalGainLoss = gainLossAssets.reduce((sum, a) => sum + (a.unrealizedGainLoss ?? 0), 0);
  const totalCostBasis = gainLossAssets.reduce((sum, a) => sum + (a.acquisitionCost ?? 0), 0);
  const gainLossPercent =
    totalCostBasis > 0 ? Math.round((totalGainLoss / totalCostBasis) * 1000) / 10 : 0;
  const hasGainLoss = gainLossAssets.length > 0;
  const isTotalProfit = totalGainLoss >= 0;

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.35rem] sm:text-[1.5rem] 2xl:text-[1.7rem]";
    if (text.length >= 11) return "text-[1.5rem] sm:text-[1.65rem] 2xl:text-[1.85rem]";
    return "text-[1.7rem] sm:text-[1.9rem] 2xl:text-[2.1rem]";
  };

  const netWorthText = `${!isMasked && totalNetWorth < 0 ? "−" : ""}${formatRupiah(Math.abs(totalNetWorth), isMasked)}`;
  const investmentText = formatRupiah(totalInvestmentAssets, isMasked);
  const fixedText = formatRupiah(totalFixedAssets, isMasked);

  const openCreateModal = (category: AssetCategory) => {
    setEditingAsset(null);
    setFormName("");
    setFormCategory(category);
    setFormType(category === "investment" ? "stocks" : "electronics");
    setFormValuation("");
    setFormCost("");
    setFormNotes("");
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (asset: AssetDto) => {
    setEditingAsset(asset);
    setFormName(asset.name);
    setFormCategory(asset.category);
    setFormType(asset.type);
    setFormValuation(asset.valuationAmount.toLocaleString("id-ID"));
    setFormCost(asset.acquisitionCost ? asset.acquisitionCost.toLocaleString("id-ID") : "");
    setFormNotes(asset.notes ?? "");
    setFormError("");
    setModalOpen(true);
  };

  const openQuickValuationModal = (asset: AssetDto) => {
    setValuationModalAsset(asset);
    setQuickValuationInput(asset.valuationAmount.toLocaleString("id-ID"));
    setQuickValuationError("");
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const name = formName.trim();
    if (!name) {
      setFormError("Nama aset wajib diisi.");
      return;
    }

    const valuationAmount = parsePositiveInt(formValuation);
    if (valuationAmount < 0) {
      setFormError("Taksiran nilai aset tidak boleh negatif.");
      return;
    }
    if (valuationAmount > MAX_IDR_AMOUNT) {
      setFormError("Taksiran nilai aset maksimal Rp 2.147.483.647.");
      return;
    }

    const acquisitionCost = formCost ? parsePositiveInt(formCost) : null;
    if (acquisitionCost !== null && acquisitionCost > MAX_IDR_AMOUNT) {
      setFormError("Harga beli / perolehan maksimal Rp 2.147.483.647.");
      return;
    }

    if (editingAsset) {
      updateAssetMutation.mutate({
        id: editingAsset.id,
        payload: {
          name,
          category: formCategory,
          type: formType,
          valuationAmount,
          acquisitionCost,
          notes: formNotes.trim() || null,
        },
      });
    } else {
      createAssetMutation.mutate({
        name,
        category: formCategory,
        type: formType,
        valuationAmount,
        acquisitionCost,
        notes: formNotes.trim() || null,
      });
    }
  };

  const handleSaveQuickValuation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valuationModalAsset) return;

    const valuationAmount = parsePositiveInt(quickValuationInput);
    if (valuationAmount < 0) {
      setQuickValuationError("Taksiran nilai aset tidak boleh negatif.");
      return;
    }
    if (valuationAmount > MAX_IDR_AMOUNT) {
      setQuickValuationError("Taksiran nilai aset maksimal Rp 2.147.483.647.");
      return;
    }

    updateAssetMutation.mutate({
      id: valuationModalAsset.id,
      payload: {
        valuationAmount,
      },
    });
  };

  const renderAssetSection = (
    title: string,
    categoryKey: AssetCategory,
    items: AssetDto[],
    totalAmount: number,
  ) => {
    return (
      <Card className="h-full space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div>
            <h2 className="text-base font-extrabold text-[var(--foreground)]">{title}</h2>
            <p className="text-xs text-[var(--muted-foreground)]">
              Total{" "}
              <strong className="font-mono text-[var(--foreground)]">
                {formatRupiah(totalAmount, isMasked)}
              </strong>{" "}
              · {items.length} aset
            </p>
          </div>
          {items.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openCreateModal(categoryKey)}
              className="gap-1.5"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>Tambah</span>
            </Button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="space-y-3 rounded-[12px] border border-dashed border-[var(--border)] p-6 text-center">
            <p className="text-xs text-[var(--muted-foreground)]">
              {categoryKey === "investment"
                ? "Belum ada aset investasi tercatat."
                : "Belum ada aset fisik tercatat."}
            </p>
            <Button
              variant="secondary"
              onClick={() => openCreateModal(categoryKey)}
              className="gap-1.5"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>{categoryKey === "investment" ? "Catat Investasi" : "Catat Aset Fisik"}</span>
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {items.map((asset) => {
              const meta = ASSET_TYPE_META[asset.type] ?? { label: "Aset", code: "ASET" };
              const assetHasGainLoss = asset.unrealizedGainLoss != null;
              const isProfit = (asset.unrealizedGainLoss ?? 0) >= 0;

              return (
                <div key={asset.id} className="space-y-2.5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className="flex h-10 w-12 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--surface)] font-mono text-[10px] font-extrabold tracking-wider text-[var(--primary)]"
                        aria-hidden="true"
                      >
                        {meta.code}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="truncate text-sm font-bold text-[var(--foreground)]">
                            {asset.name}
                          </strong>
                          <Badge tone="neutral">{meta.label}</Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted-foreground)]">
                          {asset.acquisitionCost != null && asset.acquisitionCost > 0 && (
                            <span>Modal {formatRupiah(asset.acquisitionCost, isMasked)}</span>
                          )}
                          {assetHasGainLoss && (
                            <span
                              className={`font-mono text-[11px] font-semibold ${
                                isMasked
                                  ? "text-[var(--muted-foreground)]"
                                  : isProfit
                                    ? "text-[var(--color-text-success)]"
                                    : "text-[var(--destructive)]"
                              }`}
                            >
                              {isMasked ? (
                                formatRupiah(asset.unrealizedGainLoss!, true)
                              ) : (
                                <>
                                  {isProfit ? "+" : ""}
                                  {formatRupiah(asset.unrealizedGainLoss!)} ({isProfit ? "+" : ""}
                                  {asset.unrealizedGainLossPercent}%)
                                </>
                              )}
                            </span>
                          )}
                          {asset.notes && (
                            <span className="max-w-[200px] truncate text-[11px] opacity-75">
                              · {asset.notes}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                        Nilai Taksiran
                      </span>
                      <span className="font-mono text-sm font-extrabold text-[var(--foreground)]">
                        {formatRupiah(asset.valuationAmount, isMasked)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openQuickValuationModal(asset)}
                      title="Perbarui taksiran harga pasar"
                    >
                      Update Nilai
                    </Button>
                    <button
                      type="button"
                      onClick={() => openEditModal(asset)}
                      aria-label={`Edit ${asset.name}`}
                      title="Edit data aset"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                    >
                      <EditIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingAsset(asset)}
                      aria-label={`Hapus ${asset.name}`}
                      title="Hapus aset ini"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      {/* Editorial Page Heading */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
          Aset &amp; <span className="text-[var(--color-accent)]">kekayaan bersih.</span>
        </h1>

        <Button
          onClick={() => openCreateModal("investment")}
          className="w-full justify-center gap-2 sm:w-auto"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Tambah Aset</span>
        </Button>
      </div>

      {/* Row 1: 4 Bento Balance-Sheet Cards (no repeated figures below) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Sky: Kekayaan Bersih + proportional Aset vs Utang */}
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
            <span
              className="inline-flex max-w-[60%] items-center truncate rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "rgba(11, 33, 53, 0.12)" }}
              title={financialStage.description}
            >
              {financialStage.title}
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(netWorthText)}`}
            >
              {netWorthText}
            </p>
          </div>

          <div className="space-y-1.5">
            <div
              role="img"
              aria-label={`Aset ${assetSharePercent}% berbanding utang ${100 - assetSharePercent}%`}
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-black/10"
            >
              {balanceTotal > 0 && (
                <>
                  <div
                    className="h-full bg-[var(--color-accent)] transition-all duration-500"
                    style={{ width: `${assetSharePercent}%` }}
                  />
                  <div className="h-full flex-1 bg-[#e5484d]" />
                </>
              )}
            </div>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-sky-muted)" }}>
              Aset {formatRupiah(totalAssets, isMasked)} · Utang{" "}
              {formatRupiah(totalLiabilities, isMasked)}
            </p>
            <p className={`truncate text-[11px] font-bold ${ratioTextClass}`}>
              {isMasked
                ? "Rasio utang tersembunyi"
                : isRatioInfinite
                  ? "Rasio utang > 100% (aset ≤ Rp0)"
                  : `Rasio utang ${debtToAssetRatio}% · ideal ≤ 35%`}
            </p>
          </div>
        </div>

        {/* Green: Portofolio Investasi + unrealized P/L */}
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
              Portofolio Investasi
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              {breakdown.investments.length} aset
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(investmentText)}`}
            >
              {investmentText}
            </p>
          </div>

          <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-green-muted)" }}>
            {hasGainLoss
              ? isMasked
                ? "Untung/rugi tersembunyi"
                : `${isTotalProfit ? "Untung" : "Rugi"} ${isTotalProfit ? "+" : "−"}${formatRupiah(Math.abs(totalGainLoss))} (${isTotalProfit ? "+" : ""}${gainLossPercent}%)`
              : breakdown.investments.length > 0
                ? "Isi modal beli untuk melihat untung/rugi"
                : "Belum ada investasi tercatat"}
          </p>
        </div>

        {/* Lavender: Aset Tetap & Fisik */}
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
              Aset Tetap &amp; Fisik
            </span>
            <span className="text-xs font-bold opacity-80">
              {breakdown.fixedAssets.length} aset
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-lavender-fg)] ${kpiSizeClass(fixedText)}`}
            >
              {fixedText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-lavender-muted)" }}
          >
            {breakdown.fixedAssets.length > 0
              ? "Properti, kendaraan, gadget & lainnya"
              : "Belum ada aset fisik tercatat"}
          </p>
        </div>

        {/* Neutral: Kas Likuid & Utang summary (details live in Dompet / Kartu & Utang) */}
        <div className="bento-card-lift flex min-h-[192px] flex-col justify-between rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--color-text-accent)]">
              Kas &amp; Utang
            </span>
            <span className="text-xs font-bold text-[var(--muted-foreground)]">
              {breakdown.liquidWallets.length} dompet · {breakdown.liabilities.length} utang
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted-foreground)]">
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--chart-income)]/15 text-[11px] font-bold text-[var(--chart-income)]"
                >
                  ↑
                </span>
                Kas likuid
              </span>
              <span className="tabular-nums font-mono text-sm font-extrabold text-[var(--foreground)]">
                {formatRupiah(totalLiquidAssets, isMasked)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted-foreground)]">
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--destructive)]/15 text-[11px] font-bold text-[var(--destructive)]"
                >
                  ↓
                </span>
                Total utang
              </span>
              <span
                className={`tabular-nums font-mono text-sm font-extrabold ${
                  isMasked ? "text-[var(--foreground)]" : "text-[var(--destructive)]"
                }`}
              >
                {formatRupiah(totalLiabilities, isMasked)}
              </span>
            </div>
          </div>

          <p className="truncate text-xs font-medium text-[var(--muted-foreground)]">
            Rincian di menu Dompet &amp; Kartu &amp; Utang
          </p>
        </div>
      </div>

      {/* Row 2: Investment | Fixed Assets side by side */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        {renderAssetSection(
          "Portofolio Investasi",
          "investment",
          breakdown.investments,
          totalInvestmentAssets,
        )}
        {renderAssetSection("Aset Tetap & Fisik", "fixed", breakdown.fixedAssets, totalFixedAssets)}
      </div>

      {/* Modal Tambah / Edit Aset */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingAsset ? "Edit Data Aset" : "Tambah Aset Baru"}
        subtitle="Catat portofolio investasi atau aset fisik untuk memperbarui kalkulasi Net Worth"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setModalOpen(false)}
              disabled={createAssetMutation.isPending || updateAssetMutation.isPending}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="asset-form"
              disabled={createAssetMutation.isPending || updateAssetMutation.isPending}
            >
              {editingAsset ? "Simpan Perubahan" : "Simpan Aset"}
            </Button>
          </div>
        }
      >
        <form id="asset-form" onSubmit={handleSaveForm} className="space-y-4">
          {formError && <Banner status="error" title={formError} collapsible={false} />}

          <TextInput
            label="Nama Aset"
            value={formName}
            onChange={setFormName}
            placeholder="Contoh: Emas Antam, Saham BBCA"
            isRequired
            width="100%"
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Selector
              label="Kategori Utama"
              value={formCategory}
              onChange={(val) => {
                if (val) setFormCategory(val as AssetCategory);
              }}
              width="100%"
              options={[
                { value: "investment", label: "Investasi (Likuid)" },
                { value: "fixed", label: "Aset Fisik (Tetap)" },
              ]}
            />

            <Selector
              label="Tipe Aset"
              value={formType}
              onChange={(val) => {
                if (val) setFormType(val as AssetType);
              }}
              width="100%"
              options={Object.entries(ASSET_TYPE_META).map(([key, meta]) => ({
                value: key,
                label: meta.label,
              }))}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <RupiahInput
              label="Nilai Sekarang"
              value={formValuation}
              onChange={setFormValuation}
              placeholder="0"
              isRequired
            />

            <RupiahInput
              label="Modal Awal (Opsional)"
              value={formCost}
              onChange={setFormCost}
              placeholder="0"
            />
          </div>

          <TextInput
            label="Catatan Tambahan (Opsional)"
            value={formNotes}
            onChange={setFormNotes}
            placeholder="Contoh: Portofolio Bibit, BPKB lengkap"
            width="100%"
          />
        </form>
      </ModalSheet>

      {/* Modal Quick Valuation Update (Re-quote) */}
      <ModalSheet
        open={valuationModalAsset !== null}
        onClose={() => setValuationModalAsset(null)}
        title="Perbarui Nilai Taksiran Aset"
        subtitle={
          valuationModalAsset
            ? `Taksiran harga pasar terkini untuk "${valuationModalAsset.name}"`
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setValuationModalAsset(null)}
              disabled={updateAssetMutation.isPending}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="asset-quick-val-form"
              disabled={updateAssetMutation.isPending}
            >
              Perbarui Valuasi
            </Button>
          </div>
        }
      >
        <form id="asset-quick-val-form" onSubmit={handleSaveQuickValuation} className="space-y-4">
          {quickValuationError && (
            <Banner status="error" title={quickValuationError} collapsible={false} />
          )}

          <RupiahInput
            label="Nilai Taksiran Terkini (Rupiah)"
            description="Nilai pasar wajar aset saat ini. Perubahan akan langsung mengkalkulasi ulang total Net Worth Anda."
            value={quickValuationInput}
            onChange={setQuickValuationInput}
            placeholder="0"
            size="lg"
            isRequired
          />
        </form>
      </ModalSheet>

      {/* Modal Konfirmasi Hapus Aset */}
      <ModalSheet
        open={deletingAsset !== null}
        onClose={() => setDeletingAsset(null)}
        title="Hapus Aset?"
        subtitle={deletingAsset ? `Konfirmasi penghapusan aset "${deletingAsset.name}"` : undefined}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDeletingAsset(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteAssetMutation.isPending}
              onClick={() => {
                if (deletingAsset) {
                  deleteAssetMutation.mutate(deletingAsset.id);
                }
              }}
            >
              Hapus Aset
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-[var(--foreground)]">
            Apakah Anda yakin ingin menghapus data aset <strong>{deletingAsset?.name}</strong>{" "}
            senilai{" "}
            <strong>
              {deletingAsset ? formatRupiah(deletingAsset.valuationAmount, isMasked) : ""}
            </strong>
            ?
          </p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Tindakan ini permanen dan akan mengurangi total kekayaan bersih Anda.
          </p>
        </div>
      </ModalSheet>
    </div>
  );
}
