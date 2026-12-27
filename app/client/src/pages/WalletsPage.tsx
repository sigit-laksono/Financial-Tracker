import { type CSSProperties, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { TextInput } from "@astryxdesign/core/TextInput";
import { RupiahInput } from "../components/AstryxInputs";
import { api, ApiError, type WalletDto } from "../lib/api";
import {
  MAX_IDR_AMOUNT,
  formatCompactRupiah,
  formatRupiah,
  parsePositiveInt,
} from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { BankBadge } from "../components/BankBadge";
import { EditIcon, PlusIcon, SettingsIcon, TrashIcon, WalletIcon } from "../components/Icons";
import { ReconcileModal } from "../components/ReconcileModal";
import { Badge, Button, ModalSheet, StateView } from "../components/UI";
import { WalletFormModal } from "../components/WalletFormModal";

function CreditCardRecurringFeesModal({
  wallet,
  onClose,
  onToast,
}: {
  wallet: WalletDto | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const [feeName, setFeeName] = useState("");
  const [feeAmount, setFeeAmount] = useState("");
  const [formError, setFormError] = useState("");

  const walletId = wallet?.id ?? 0;

  const { data: feesData, isLoading } = useQuery({
    queryKey: ["wallet-recurring-fees", walletId],
    queryFn: () => api.getWalletRecurringFees(walletId),
    enabled: Boolean(wallet),
  });

  const invalidateFees = async () => {
    await queryClient.invalidateQueries({ queryKey: ["wallet-recurring-fees", walletId] });
    await queryClient.invalidateQueries({ queryKey: ["debts"] });
    await queryClient.invalidateQueries({ queryKey: ["wallets"] });
    await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
  };

  const addMutation = useMutation({
    mutationFn: () =>
      api.createWalletRecurringFee(walletId, {
        name: feeName.trim(),
        amount: parsePositiveInt(feeAmount),
        isActive: true,
      }),
    onSuccess: async () => {
      await invalidateFees();
      setFeeName("");
      setFeeAmount("");
      setFormError("");
      onToast(`Biaya rutin untuk ${wallet?.name ?? "kartu"} ditambahkan`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal menambah biaya rutin.";
      setFormError(msg);
      onToast(msg);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ feeId, isActive }: { feeId: number; isActive: boolean }) =>
      api.updateWalletRecurringFee(walletId, feeId, { isActive }),
    onSuccess: async () => {
      await invalidateFees();
      onToast("Status biaya rutin diperbarui");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal memperbarui status biaya.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (feeId: number) => api.deleteWalletRecurringFee(walletId, feeId),
    onSuccess: async () => {
      await invalidateFees();
      onToast("Biaya rutin dihapus");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal menghapus biaya rutin.");
    },
  });

  const fees = feesData?.fees ?? [];

  return (
    <ModalSheet
      open={Boolean(wallet)}
      onClose={onClose}
      title="Biaya Rutin Kartu Kredit"
      subtitle={wallet ? `${wallet.name} · Otomatis dicatat tiap tutup buku` : undefined}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose} className="w-full sm:w-auto">
            Tutup
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {isLoading ? (
          <div className="space-y-2 rounded-[12px] border border-[var(--color-border)] bg-[var(--surface)] p-4">
            <Skeleton width="60%" height={16} radius={2} index={0} />
            <Skeleton width="90%" height={14} radius={2} index={1} />
          </div>
        ) : fees.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-center text-xs text-[var(--muted-foreground)]">
            Belum ada biaya rutin terdaftar (mis. Biaya Meterai, Iuran Tahunan).
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--card)]">
            {fees.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 p-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold text-[var(--foreground)]">{f.name}</span>
                    <Badge
                      tone={f.isActive ? "soft" : "neutral"}
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {f.isActive ? "Aktif" : "Nonaktif"}
                    </Badge>
                  </div>
                  <p className="tabular-nums font-mono text-[var(--muted-foreground)]">
                    {formatRupiah(f.amount, isMasked)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={toggleMutation.isPending}
                    onClick={() => toggleMutation.mutate({ feeId: f.id, isActive: !f.isActive })}
                  >
                    {f.isActive ? "Nonaktifkan" : "Aktifkan"}
                  </Button>
                  <IconButton
                    label={`Hapus biaya ${f.name}`}
                    variant="ghost"
                    size="sm"
                    isDisabled={deleteMutation.isPending}
                    icon={<TrashIcon className="h-4 w-4 text-[var(--color-text-error)]" />}
                    onClick={() => deleteMutation.mutate(f.id)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Form tambah biaya rutin */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!feeName.trim()) {
              setFormError("Nama biaya wajib diisi.");
              return;
            }
            const parsedFeeAmount = parsePositiveInt(feeAmount);
            if (parsedFeeAmount <= 0) {
              setFormError("Nominal biaya harus lebih dari Rp0.");
              return;
            }
            if (parsedFeeAmount > MAX_IDR_AMOUNT) {
              setFormError("Nominal biaya maksimal Rp 2.147.483.647.");
              return;
            }
            setFormError("");
            addMutation.mutate();
          }}
          className="space-y-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3.5"
        >
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
            Tambah Biaya Rutin Baru
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <TextInput
              label="Nama biaya"
              isLabelHidden
              value={feeName}
              onChange={(val) => {
                setFeeName(val);
                setFormError("");
              }}
              placeholder="Contoh: Biaya Meterai"
              width="100%"
            />
            <RupiahInput
              label="Nominal biaya"
              isLabelHidden
              value={feeAmount}
              onChange={(val) => {
                setFeeAmount(val);
                setFormError("");
              }}
              placeholder="Nominal (Rp)"
            />
          </div>
          {formError && <Banner status="error" title={formError} collapsible={false} />}
          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={addMutation.isPending}
              className="w-full text-xs sm:w-auto"
            >
              <PlusIcon className="h-4 w-4" />
              <span>{addMutation.isPending ? "Menyimpan..." : "Tambah Biaya Rutin"}</span>
            </Button>
          </div>
        </form>
      </div>
    </ModalSheet>
  );
}

function walletGroupLabel(w: WalletDto): string {
  if (w.accountGroup === "cash" || w.type === "cash") return "Tunai";
  if (w.accountGroup === "ewallet" || w.type === "ewallet") return "E-Wallet";
  return "Bank";
}

function walletGroupOrder(w: WalletDto): number {
  if (w.accountGroup === "cash" || w.type === "cash") return 2;
  if (w.accountGroup === "ewallet" || w.type === "ewallet") return 1;
  return 0;
}

export function WalletsPage({
  onToast,
  onOpenQuickAdd,
}: {
  onToast: (msg: string) => void;
  onOpenQuickAdd?: (mode: "expense" | "transfer", initialWalletId?: number) => void;
}) {
  const { isMasked } = usePrivacyMode();
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WalletDto | null>(null);
  const [reconcileWallet, setReconcileWallet] = useState<WalletDto | null>(null);
  const [feeWallet, setFeeWallet] = useState<WalletDto | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => api.getWallets(),
  });

  const wallets = data?.wallets ?? [];

  const {
    liquidWallets,
    creditWallets,
    spendableTotal,
    spendableCount,
    savingsTotal,
    savingsCount,
    totalLiquid,
    creditUsedTotal,
    creditLimitTotal,
    creditRemainingTotal,
    activeCreditCount,
  } = useMemo(() => {
    const liquidList: WalletDto[] = [];
    const creditList: WalletDto[] = [];
    let spendable = 0;
    let spendCount = 0;
    let savings = 0;
    let saveCount = 0;
    let ccUsed = 0;
    let ccLimit = 0;
    let ccActive = 0;

    for (const w of wallets) {
      if (w.type === "credit_card" || w.accountGroup === "credit") {
        creditList.push(w);
        if (w.isActive) {
          ccActive += 1;
          ccUsed += Math.max(0, w.limitUsed);
          ccLimit += Math.max(0, w.creditLimit ?? 0);
        }
      } else {
        liquidList.push(w);
        if (w.isActive) {
          if (w.role === "savings") {
            savings += w.balance;
            saveCount += 1;
          } else {
            spendable += w.balance;
            spendCount += 1;
          }
        }
      }
    }

    liquidList.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const groupDiff = walletGroupOrder(a) - walletGroupOrder(b);
      if (groupDiff !== 0) return groupDiff;
      return a.sortOrder - b.sortOrder;
    });

    creditList.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return a.sortOrder - b.sortOrder;
    });

    return {
      liquidWallets: liquidList,
      creditWallets: creditList,
      spendableTotal: spendable,
      spendableCount: spendCount,
      savingsTotal: savings,
      savingsCount: saveCount,
      totalLiquid: spendable + savings,
      creditUsedTotal: ccUsed,
      creditLimitTotal: ccLimit,
      creditRemainingTotal: Math.max(0, ccLimit - ccUsed),
      activeCreditCount: ccActive,
    };
  }, [wallets]);

  if (isLoading) {
    return (
      <StateView
        kind="loading"
        title="Memuat dompet & akun..."
        description="Mengambil saldo rekening dan dompet digital terkini."
      />
    );
  }

  if (error) {
    return (
      <StateView
        kind="error"
        title="Gagal memuat daftar dompet"
        description={error instanceof Error ? error.message : "Terjadi kesalahan saat memuat data."}
        actionLabel="Coba Lagi"
        onAction={() => refetch()}
      />
    );
  }

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.35rem] sm:text-[1.5rem] 2xl:text-[1.7rem]";
    if (text.length >= 11) return "text-[1.5rem] sm:text-[1.65rem] 2xl:text-[1.85rem]";
    return "text-[1.7rem] sm:text-[1.9rem] 2xl:text-[2.1rem]";
  };

  const spendableText = formatRupiah(spendableTotal, isMasked);
  const savingsText = formatRupiah(savingsTotal, isMasked);
  const ccUsedText = formatRupiah(creditUsedTotal, isMasked);
  const ccUtilizationPercent =
    creditLimitTotal > 0
      ? Math.min(100, Math.round((creditUsedTotal / creditLimitTotal) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Editorial Header + Top-Right Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
            Dompet &amp; <span className="text-[var(--color-accent)]">rekening.</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenQuickAdd && (
            <Button
              variant="secondary"
              onClick={() => onOpenQuickAdd("transfer")}
              className="flex-1 sm:flex-none"
            >
              Transfer Antar Dompet
            </Button>
          )}
          <Button
            variant="primary"
            onClick={() => {
              setEditingWallet(null);
              setWalletModalOpen(true);
            }}
            className="flex-1 shrink-0 sm:flex-none"
          >
            <PlusIcon className="h-4 w-4" />
            <span>Tambah Dompet</span>
          </Button>
        </div>
      </div>

      {/* Empty State */}
      {wallets.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[var(--radius-container)] border border-dashed border-[var(--border)] bg-[var(--card)] p-12 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--surface)] text-[var(--primary)]">
            <WalletIcon className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-[var(--foreground)]">Belum Ada Dompet / Akun</h2>
          <p className="mt-1 max-w-sm text-xs text-[var(--muted-foreground)]">
            Tambahkan rekening bank, e-wallet, kas tunai, atau kartu kredit pertama Anda untuk mulai
            mencatat saldo.
          </p>
          <Button
            type="button"
            className="mt-4"
            onClick={() => {
              setEditingWallet(null);
              setWalletModalOpen(true);
            }}
          >
            <PlusIcon className="h-4 w-4" />
            <span>Tambah Dompet Baru</span>
          </Button>
        </div>
      ) : (
        <>
          {/* 3 Bento Summary Cards: Kas Siap Pakai | Tabungan Terpisah | Limit Kredit Terpakai */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {/* Green: Kas Siap Pakai */}
            <div
              style={
                {
                  "--color-text-primary": "var(--bento-green-fg)",
                } as CSSProperties
              }
              className="bento-card-lift flex min-h-[164px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-5 text-[var(--bento-green-fg)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
                  Kas Siap Pakai
                </span>
                <span
                  className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
                  style={{ backgroundColor: "var(--bento-green-chip)" }}
                >
                  {spendableCount} dompet
                </span>
              </div>

              <div className="my-2 overflow-hidden">
                <p
                  className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(spendableText)}`}
                >
                  {spendableText}
                </p>
              </div>

              <p
                className="truncate text-xs font-semibold"
                style={{ color: "var(--bento-green-muted)" }}
              >
                Total likuid {formatRupiah(totalLiquid, isMasked)}
              </p>
            </div>

            {/* Sky Blue: Tabungan Terpisah */}
            <div
              style={
                {
                  "--color-text-primary": "var(--bento-sky-fg)",
                } as CSSProperties
              }
              className="bento-card-lift flex min-h-[164px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-[var(--bento-sky-fg)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
                  Tabungan Terpisah
                </span>
                <span className="text-xs font-bold opacity-80">{savingsCount} dompet</span>
              </div>

              <div className="my-2 overflow-hidden">
                <p
                  className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(savingsText)}`}
                >
                  {savingsText}
                </p>
              </div>

              <p
                className="truncate text-xs font-semibold"
                style={{ color: "var(--bento-sky-muted)" }}
              >
                {savingsCount > 0
                  ? "Aman · tidak dihitung kas belanja"
                  : "Ubah peran dompet ke Tabungan bila perlu"}
              </p>
            </div>

            {/* Lavender: Limit Kredit Terpakai */}
            <div
              style={
                {
                  "--color-text-primary": "var(--bento-lavender-fg)",
                } as CSSProperties
              }
              className="bento-card-lift flex min-h-[164px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-lavender-bg)] p-5 text-[var(--bento-lavender-fg)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
                  Limit Kredit Terpakai
                </span>
                <span className="text-xs font-bold opacity-80">
                  {activeCreditCount > 0 ? `${ccUtilizationPercent}%` : "0 kartu"}
                </span>
              </div>

              <div className="my-2 overflow-hidden">
                <p
                  className={`bento-kpi-value font-extrabold text-[var(--bento-lavender-fg)] ${kpiSizeClass(ccUsedText)}`}
                >
                  {ccUsedText}
                </p>
              </div>

              <div className="space-y-1.5">
                {activeCreditCount > 0 && creditLimitTotal > 0 && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-black/15">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        ccUtilizationPercent >= 80
                          ? "bg-[var(--destructive)]"
                          : "bg-[var(--color-accent)]"
                      }`}
                      style={{ width: `${Math.max(6, ccUtilizationPercent)}%` }}
                    />
                  </div>
                )}
                <p
                  className="truncate text-xs font-semibold"
                  style={{ color: "var(--bento-lavender-muted)" }}
                >
                  {activeCreditCount > 0
                    ? `Sisa limit ${formatRupiah(creditRemainingTotal, isMasked)}`
                    : "Belum ada kartu kredit aktif"}
                </p>
              </div>
            </div>
          </div>

          {/* Unified Compact Liquid Wallets Grid */}
          {liquidWallets.length > 0 && (
            <section aria-labelledby="liquid-wallets-heading" className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2
                  id="liquid-wallets-heading"
                  className="text-base font-extrabold text-[var(--foreground)]"
                >
                  Dompet &amp; Rekening Likuid
                </h2>
                <span className="text-xs font-semibold text-[var(--muted-foreground)]">
                  {liquidWallets.filter((w) => w.isActive).length} akun aktif · Subtotal{" "}
                  <strong className="tabular-nums font-mono font-bold text-[var(--foreground)]">
                    {formatRupiah(totalLiquid, isMasked)}
                  </strong>
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {liquidWallets.map((w) => {
                  const accountLabel = w.accountNumber
                    ? isMasked
                      ? `••••${w.accountNumber.slice(-4)}`
                      : w.accountNumber
                    : null;

                  return (
                    <div
                      key={w.id}
                      className={`bento-card-lift flex flex-col justify-between gap-4 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 ${
                        !w.isActive ? "opacity-65" : ""
                      }`}
                    >
                      {/* Top Row: Provider Icon + Name + Group/Role Tags */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <BankBadge
                            provider={w.provider || "other"}
                            size="md"
                            className="shrink-0"
                          />
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-bold text-[var(--foreground)]">
                              {w.name}
                            </h3>
                            <p className="truncate text-xs text-[var(--muted-foreground)]">
                              {accountLabel ? (
                                <span className="tabular-nums font-mono">{accountLabel}</span>
                              ) : (
                                walletGroupLabel(w)
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                          {w.role === "savings" ? (
                            <Badge tone="soft">Tabungan</Badge>
                          ) : (
                            <Badge tone="neutral">{walletGroupLabel(w)}</Badge>
                          )}
                          {!w.isActive && <Badge tone="neutral">Nonaktif</Badge>}
                        </div>
                      </div>

                      {/* Bottom Row: Balance + Discoverable Cocokkan & Edit Actions */}
                      <div className="flex items-end justify-between gap-2 border-t border-[var(--border)] pt-3">
                        <p className="metric-value-compact font-extrabold text-[var(--foreground)]">
                          {formatRupiah(w.balance, isMasked)}
                        </p>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setReconcileWallet(w)}
                            className="inline-flex h-8 items-center rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--primary)]"
                          >
                            Cocokkan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingWallet(w);
                              setWalletModalOpen(true);
                            }}
                            aria-label={`Edit ${w.name}`}
                            title={`Edit ${w.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                          >
                            <EditIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Credit Cards & Paylater Section */}
          {creditWallets.length > 0 && (
            <section aria-labelledby="credit-wallets-heading" className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2
                  id="credit-wallets-heading"
                  className="text-base font-extrabold text-[var(--foreground)]"
                >
                  Kartu Kredit &amp; Paylater
                </h2>
                {creditWallets.length > 1 && (
                  <span className="text-xs font-semibold text-[var(--muted-foreground)]">
                    Total terpakai{" "}
                    <strong className="tabular-nums font-mono font-bold text-[var(--foreground)]">
                      {formatRupiah(creditUsedTotal, isMasked)}
                    </strong>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {creditWallets.map((w) => {
                  const creditLimit = w.creditLimit ?? 0;
                  const usedAmount = Math.max(0, w.limitUsed);
                  const remainingLimit = Math.max(0, creditLimit - usedAmount);
                  const usedPercent =
                    creditLimit > 0
                      ? Math.min(100, Math.max(0, Math.round((usedAmount / creditLimit) * 100)))
                      : 0;
                  const ccSchedule =
                    w.cutoffDay || w.paymentDay
                      ? `Tutup buku ${w.cutoffDay ?? "-"} · Jatuh tempo ${w.paymentDay ?? "-"}`
                      : null;

                  return (
                    <div
                      key={w.id}
                      className={`bento-card-lift flex flex-col justify-between gap-4 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 ${
                        !w.isActive ? "opacity-65" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <BankBadge
                            provider={w.provider || "other"}
                            size="md"
                            className="shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="truncate text-sm font-bold text-[var(--foreground)]">
                                {w.name}
                              </h3>
                              {!w.isActive && <Badge tone="neutral">Nonaktif</Badge>}
                            </div>
                            {ccSchedule && (
                              <p className="text-xs text-[var(--muted-foreground)]">{ccSchedule}</p>
                            )}
                          </div>
                        </div>

                        <Badge
                          tone={
                            usedPercent >= 80
                              ? "danger"
                              : usedPercent >= 50
                                ? "highlight"
                                : "primary"
                          }
                        >
                          {usedPercent}% terpakai
                        </Badge>
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                            Limit Terpakai
                          </span>
                          <p className="metric-value-compact mt-0.5 font-extrabold text-[var(--foreground)]">
                            {formatRupiah(usedAmount, isMasked)}
                          </p>
                        </div>

                        <div
                          className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface)]"
                          role="progressbar"
                          aria-valuenow={usedPercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Pemakaian limit ${usedPercent}%`}
                        >
                          <div
                            className={`h-full rounded-full transition-all ${
                              usedPercent >= 80
                                ? "bg-[var(--destructive)]"
                                : usedPercent >= 50
                                  ? "bg-[var(--highlight)]"
                                  : "bg-[var(--color-accent)]"
                            }`}
                            style={{ width: `${Math.max(usedAmount > 0 ? 4 : 0, usedPercent)}%` }}
                          />
                        </div>

                        <p className="text-xs text-[var(--muted-foreground)]">
                          Sisa{" "}
                          <strong className="tabular-nums font-bold text-[var(--foreground)]">
                            {formatRupiah(remainingLimit, isMasked)}
                          </strong>{" "}
                          dari{" "}
                          <span className="tabular-nums">
                            {formatCompactRupiah(creditLimit, isMasked)}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                        <button
                          type="button"
                          onClick={() => setFeeWallet(w)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--primary)]"
                        >
                          <SettingsIcon className="h-3.5 w-3.5 text-[var(--primary)]" />
                          <span>Biaya Rutin</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingWallet(w);
                            setWalletModalOpen(true);
                          }}
                          aria-label={`Edit ${w.name}`}
                          title={`Edit ${w.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                        >
                          <EditIcon className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      {/* Modals */}
      <WalletFormModal
        open={walletModalOpen}
        onClose={() => setWalletModalOpen(false)}
        wallet={editingWallet}
        onSuccess={(msg) => onToast(msg)}
        onOpenReconcile={(w) => setReconcileWallet(w)}
      />

      <ReconcileModal
        wallet={reconcileWallet}
        onClose={() => setReconcileWallet(null)}
        onSuccess={(msg) => onToast(msg)}
      />

      <CreditCardRecurringFeesModal
        key={feeWallet?.id ?? "closed"}
        wallet={feeWallet}
        onClose={() => setFeeWallet(null)}
        onToast={onToast}
      />
    </div>
  );
}
