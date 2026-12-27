import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { formatLongDateId, RupiahInput, toIsoDate } from "../components/AstryxInputs";
import { api, ApiError, type GoalDto, type WalletDto } from "../lib/api";
import {
  formatCompactRupiah,
  formatRupiah,
  formatShortDate,
  parsePositiveInt,
} from "../lib/format";
import { budgetKeys } from "../lib/queryKeys";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import {
  AlertIcon,
  EditIcon,
  GoalsIcon,
  LightbulbIcon,
  PlusIcon,
  ShieldIcon,
  TrashIcon,
} from "../components/Icons";
import { Badge, Button, Card, ModalSheet, StateView } from "../components/UI";

const POPULAR_EMOJIS = ["🎯", "🛡️", "🏠", "🚗", "✈️", "💻", "💍", "🎓", "👶", "🏖️", "💰", "📱"];

export function GoalsPage({ onToast }: { onToast: (msg: string) => void }) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalPresetEmergency, setGoalPresetEmergency] = useState(false);
  const [editingGoal, setEditingGoal] = useState<GoalDto | null>(null);
  const [contributeGoal, setContributeGoal] = useState<GoalDto | null>(null);
  const [deletingGoal, setDeletingGoal] = useState<GoalDto | null>(null);

  const {
    data: goalsData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["goals"],
    queryFn: () => api.getGoals(),
  });

  const { data: walletsData } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => api.getWallets(),
  });

  const goals = goalsData?.goals ?? [];
  const emergencyFund = goalsData?.emergencyFund;
  // Memoized: the goal modals reset their form when this array changes identity, so a fresh
  // array on every render would wipe what the user is typing.
  const activeWallets = useMemo(
    () => (walletsData?.wallets ?? []).filter((w) => w.isActive && w.type !== "credit_card"),
    [walletsData],
  );

  const deleteGoalMutation = useMutation({
    mutationFn: (id: number) => api.deleteGoal(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["goals"] });
      const name = deletingGoal?.name ?? "Target tabungan";
      setDeletingGoal(null);
      onToast(`${name} berhasil dihapus`);
    },
    onError: (err) => {
      setDeletingGoal(null);
      onToast(err instanceof ApiError ? err.message : "Gagal menghapus target.");
    },
  });

  if (isLoading) {
    return (
      <StateView
        kind="loading"
        title="Memuat target tabungan..."
        description="Menghitung ketahanan runway dana darurat dan progres tabungan."
      />
    );
  }

  if (error || !goalsData) {
    return (
      <StateView
        kind="error"
        title="Gagal memuat target tabungan"
        description={error instanceof Error ? error.message : "Terjadi kesalahan saat memuat data."}
        actionLabel="Coba Lagi"
        onAction={() => refetch()}
      />
    );
  }

  const totalCurrentAmount = goals.reduce((sum, g) => sum + g.currentAmount, 0);
  const totalTargetAmount = goals.reduce((sum, g) => sum + g.targetAmount, 0);
  const overallPercent =
    totalTargetAmount > 0
      ? Math.min(100, Math.round((totalCurrentAmount / totalTargetAmount) * 100))
      : 0;
  const completedCount = goals.filter((g) => g.percentAchieved >= 100).length;
  const goalsWithMonthlySuggestion = goals.filter(
    (g) => (g.monthlyTargetSuggested ?? 0) > 0 && g.remainingAmount > 0,
  );
  const totalMonthlySuggested = goalsWithMonthlySuggestion.reduce(
    (sum, g) => sum + (g.monthlyTargetSuggested ?? 0),
    0,
  );

  const totalEmergencyFunds = emergencyFund?.totalEmergencyFunds ?? 0;
  const runwayMonths = emergencyFund?.runwayMonths ?? 0;
  const monthlyNeedsBurn = emergencyFund?.monthlyNeedsBurnRate ?? 0;
  const hasEmergencyGoal = goals.some((g) => g.isEmergencyFund);
  const recommendedMaxMonths = emergencyFund?.recommendedMonthsMax ?? 6;
  const runwayProgressPercent =
    recommendedMaxMonths > 0
      ? Math.min(100, Math.round((runwayMonths / recommendedMaxMonths) * 100))
      : 0;

  const emergencyStatusLabel =
    !hasEmergencyGoal && totalEmergencyFunds === 0
      ? "Belum Diatur"
      : emergencyFund?.status === "excellent"
        ? "Sangat Aman"
        : emergencyFund?.status === "good"
          ? "Aman"
          : emergencyFund?.status === "warning"
            ? "Waspada"
            : "Perlu Diisi";

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.35rem] sm:text-[1.5rem] 2xl:text-[1.7rem]";
    if (text.length >= 11) return "text-[1.5rem] sm:text-[1.65rem] 2xl:text-[1.85rem]";
    return "text-[1.7rem] sm:text-[1.9rem] 2xl:text-[2.1rem]";
  };

  const totalCurrentText = formatRupiah(totalCurrentAmount, isMasked);
  const monthlySuggestedText =
    totalMonthlySuggested > 0
      ? formatRupiah(totalMonthlySuggested, isMasked)
      : goals.length > 0 && completedCount === goals.length
        ? "Tercapai"
        : "Fleksibel";

  const openNewGoal = (presetEmergency = false) => {
    setEditingGoal(null);
    setGoalPresetEmergency(presetEmergency);
    setGoalModalOpen(true);
  };

  return (
    <div className="space-y-6 pb-6 sm:pb-8">
      {/* Editorial Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
          Target &amp; <span className="text-[var(--color-accent)]">impian.</span>
        </h1>

        <Button
          onClick={() => openNewGoal(false)}
          className="w-full justify-center gap-2 sm:w-auto"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Buat Target Baru</span>
        </Button>
      </div>

      {/* Row 1: 3 Bento Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Green: Total Terkumpul */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-green-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[172px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-5 text-[var(--bento-green-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Total Terkumpul
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              {totalTargetAmount > 0 ? `${overallPercent}%` : `${goals.length} target`}
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(totalCurrentText)}`}
            >
              {totalCurrentText}
            </p>
          </div>

          <div className="space-y-1.5">
            {totalTargetAmount > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/20">
                <div
                  className="h-full rounded-full bg-white/85 transition-all duration-500"
                  style={{ width: `${Math.max(totalCurrentAmount > 0 ? 6 : 0, overallPercent)}%` }}
                />
              </div>
            )}
            <p
              className="truncate text-xs font-semibold"
              style={{ color: "var(--bento-green-muted)" }}
            >
              {totalTargetAmount > 0
                ? `dari total target ${formatRupiah(totalTargetAmount, isMasked)}`
                : "Belum ada target tabungan tercatat"}
            </p>
          </div>
        </div>

        {/* Sky Blue: Daya Tahan Dana Darurat (Runway) */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-sky-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[172px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-[var(--bento-sky-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider opacity-85">
              <ShieldIcon className="h-3.5 w-3.5" />
              <span>Dana Darurat</span>
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "rgba(11, 33, 53, 0.12)" }}
            >
              {isMasked ? "Privasi" : emergencyStatusLabel}
            </span>
          </div>

          <div className="my-2 flex items-baseline gap-1.5 overflow-hidden">
            <p className="bento-kpi-value text-[1.85rem] font-extrabold text-[var(--bento-sky-fg)] sm:text-[2.1rem]">
              {runwayMonths}
            </p>
            <span className="text-sm font-bold opacity-80">Bulan</span>
          </div>

          <div className="space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-black/15">
              <div
                className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500"
                style={{ width: `${Math.max(runwayMonths > 0 ? 6 : 0, runwayProgressPercent)}%` }}
              />
            </div>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--bento-sky-muted)" }}>
              Tersedia {formatRupiah(totalEmergencyFunds, isMasked)} · Kebutuhan{" "}
              {formatCompactRupiah(monthlyNeedsBurn, isMasked)}/bln
            </p>
          </div>
        </div>

        {/* Lavender: Rekomendasi Setoran / Bulan */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-lavender-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[172px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-lavender-bg)] p-5 text-[var(--bento-lavender-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Target Nabung / Bln
            </span>
            <span className="text-xs font-bold opacity-80">
              {completedCount}/{goals.length} tercapai
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-lavender-fg)] ${kpiSizeClass(monthlySuggestedText)}`}
            >
              {monthlySuggestedText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-lavender-muted)" }}
          >
            {totalMonthlySuggested > 0
              ? `Anjuran rutin untuk ${goalsWithMonthlySuggestion.length} target bertenggat`
              : goals.length > 0
                ? "Tambahkan tanggal target untuk hitung setoran/bln"
                : "Atur tenggat agar rekomendasi nabung terhitung otomatis"}
          </p>
        </div>
      </div>

      {/* Row 2: Target Tabungan / Goals Grid */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-extrabold text-[var(--foreground)]">
            Daftar Target Tabungan
          </h2>
          {goals.length > 0 && (
            <span className="text-xs font-semibold text-[var(--muted-foreground)]">
              {goals.length} target aktif
            </span>
          )}
        </div>

        {goals.length === 0 ? (
          <Card className="space-y-4 px-5 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--surface)] text-[var(--primary)]">
              <GoalsIcon className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[var(--foreground)]">
                Belum Ada Target Tabungan
              </h3>
              <p className="mx-auto max-w-md text-xs text-[var(--muted-foreground)]">
                Mulai dari membangun Dana Darurat 3–6 bulan pengeluaran, atau buat target tabungan
                khusus untuk rencana keuangan Anda.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button onClick={() => openNewGoal(true)} className="gap-1.5">
                <ShieldIcon className="h-4 w-4" />
                <span>Mulai Dana Darurat</span>
              </Button>
              <Button variant="secondary" onClick={() => openNewGoal(false)} className="gap-1.5">
                <PlusIcon className="h-4 w-4" />
                <span>Buat Target Lain</span>
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {goals.map((g) => (
              <div
                key={g.id}
                className="bento-card-lift flex flex-col justify-between rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-[12px] bg-[var(--surface)] text-2xl">
                        {g.emoji}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-bold text-[var(--foreground)]">
                          {g.name}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          {g.isEmergencyFund && <Badge tone="soft">Dana Darurat</Badge>}
                          {g.percentAchieved >= 100 && <Badge tone="primary">Tercapai</Badge>}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGoal(g);
                          setGoalPresetEmergency(false);
                          setGoalModalOpen(true);
                        }}
                        aria-label={`Edit ${g.name}`}
                        title={`Edit ${g.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                      >
                        <EditIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingGoal(g)}
                        aria-label={`Hapus ${g.name}`}
                        title={`Hapus ${g.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Progress & Balances */}
                  <div className="mt-4 space-y-2">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="tabular-nums font-mono text-base font-extrabold text-[var(--foreground)]">
                        {formatRupiah(g.currentAmount, isMasked)}
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                        dari {formatCompactRupiah(g.targetAmount, isMasked)}
                      </span>
                    </div>

                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          g.percentAchieved >= 100 || g.isEmergencyFund
                            ? "bg-[var(--chart-income)]"
                            : "bg-[var(--color-accent)]"
                        }`}
                        style={{ width: `${Math.min(100, g.percentAchieved)}%` }}
                      />
                    </div>

                    <div className="flex justify-between font-mono text-[11px] text-[var(--muted-foreground)]">
                      <span>Progres {g.percentAchieved}%</span>
                      <span>Sisa {formatCompactRupiah(g.remainingAmount, isMasked)}</span>
                    </div>

                    {g.monthlyTargetSuggested && g.remainingAmount > 0 && (
                      <div className="flex items-center gap-1.5 rounded-[10px] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--muted-foreground)]">
                        <LightbulbIcon className="h-3.5 w-3.5 shrink-0 text-[var(--highlight)]" />
                        <span>
                          Saran:{" "}
                          <strong className="tabular-nums text-[var(--foreground)]">
                            {formatCompactRupiah(g.monthlyTargetSuggested, isMasked)}/bln
                          </strong>
                          {g.targetDate ? ` hingga ${formatShortDate(g.targetDate)}` : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Quick Action: Setor Tabungan */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                  <span className="truncate text-[11px] text-[var(--muted-foreground)]">
                    {g.walletName ? `Dompet: ${g.walletName}` : "Saldo target gabungan"}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => setContributeGoal(g)}
                    className="min-h-[34px] px-3 text-xs font-bold"
                  >
                    Setor Dana
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Tambah/Edit Goal */}
      <GoalFormModal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        goal={editingGoal}
        presetEmergency={goalPresetEmergency}
        suggestedEmergencyTarget={monthlyNeedsBurn > 0 ? monthlyNeedsBurn * 6 : 0}
        wallets={activeWallets}
        onSuccess={(msg) => onToast(msg)}
      />

      {/* Modal Setor Tabungan (Contribute) */}
      <ContributeModal
        open={Boolean(contributeGoal)}
        onClose={() => setContributeGoal(null)}
        goal={contributeGoal}
        wallets={activeWallets}
        onSuccess={(msg) => onToast(msg)}
      />

      {/* Modal Konfirmasi Hapus Target */}
      <ModalSheet
        open={deletingGoal !== null}
        onClose={() => setDeletingGoal(null)}
        title="Hapus Target Tabungan?"
        subtitle={deletingGoal ? `Konfirmasi penghapusan target "${deletingGoal.name}"` : undefined}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDeletingGoal(null)}
              disabled={deleteGoalMutation.isPending}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteGoalMutation.isPending}
              onClick={() => {
                if (deletingGoal) {
                  deleteGoalMutation.mutate(deletingGoal.id);
                }
              }}
            >
              {deleteGoalMutation.isPending ? "Menghapus..." : "Ya, Hapus Target"}
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          <p className="text-sm text-[var(--foreground)]">
            Apakah Anda yakin ingin menghapus target <strong>{deletingGoal?.name}</strong> dengan
            progres{" "}
            <strong>
              {deletingGoal ? formatRupiah(deletingGoal.currentAmount, isMasked) : ""}
            </strong>
            ?
          </p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Menghapus target hanya menghapus rencana tabungannya; saldo di dompet dan riwayat
            transaksi Anda tidak akan hilang.
          </p>
        </div>
      </ModalSheet>
    </div>
  );
}

function GoalFormModal({
  open,
  onClose,
  goal,
  presetEmergency = false,
  suggestedEmergencyTarget = 0,
  wallets,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  goal: GoalDto | null;
  presetEmergency?: boolean;
  suggestedEmergencyTarget?: number;
  wallets: WalletDto[];
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🎯");
  const [targetAmount, setTargetAmount] = useState("");
  const [currentAmount, setCurrentAmount] = useState("0");
  const [targetDate, setTargetDate] = useState("");
  const [isEmergencyFund, setIsEmergencyFund] = useState(false);
  const [walletId, setWalletId] = useState<number | undefined>(undefined);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  const isEditing = Boolean(goal);
  const liquidWallets = useMemo(
    () => wallets.filter((w) => w.type !== "credit_card"),
    [wallets],
  );

  useEffect(() => {
    if (!open) return;
    setError("");
    if (goal) {
      setName(goal.name);
      setEmoji(goal.emoji);
      setTargetAmount(goal.targetAmount.toLocaleString("id-ID"));
      setCurrentAmount(goal.currentAmount.toLocaleString("id-ID"));
      setTargetDate(goal.targetDate ?? "");
      setIsEmergencyFund(goal.isEmergencyFund);
      setWalletId(
        goal.walletId && liquidWallets.some((w) => w.id === goal.walletId)
          ? goal.walletId
          : undefined,
      );
      setNotes(goal.notes ?? "");
    } else if (presetEmergency) {
      setName("Dana Darurat");
      setEmoji("🛡️");
      setTargetAmount(
        suggestedEmergencyTarget > 0 ? suggestedEmergencyTarget.toLocaleString("id-ID") : "",
      );
      setCurrentAmount("0");
      setTargetDate("");
      setIsEmergencyFund(true);
      setWalletId(undefined);
      setNotes("");
    } else {
      setName("");
      setEmoji("🎯");
      setTargetAmount("");
      setCurrentAmount("0");
      setTargetDate("");
      setIsEmergencyFund(false);
      setWalletId(undefined);
      setNotes("");
    }
  }, [goal, open, presetEmergency, suggestedEmergencyTarget, liquidWallets]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedTarget = parsePositiveInt(targetAmount);
      const parsedCurrent = parsePositiveInt(currentAmount);
      if (parsedTarget <= 0) throw new Error("Target nominal harus lebih dari Rp 0.");
      if (parsedTarget > 2_147_483_647 || parsedCurrent > 2_147_483_647) {
        throw new Error("Nominal maksimal Rp 2.147.483.647.");
      }
      if (!name.trim()) throw new Error("Nama target tabungan wajib diisi.");

      if (isEditing && goal) {
        return api.updateGoal(goal.id, {
          name: name.trim(),
          emoji,
          targetAmount: parsedTarget,
          currentAmount: parsedCurrent,
          targetDate: targetDate.trim() || null,
          isEmergencyFund,
          walletId: walletId || null,
          notes: notes.trim() || null,
        });
      }

      return api.createGoal({
        name: name.trim(),
        emoji,
        targetAmount: parsedTarget,
        currentAmount: parsedCurrent,
        targetDate: targetDate.trim() || null,
        isEmergencyFund,
        walletId: walletId || null,
        notes: notes.trim() || null,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["goals"] });
      onSuccess(isEditing ? `Target ${name} diperbarui` : `Target ${name} berhasil dibuat`);
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Gagal menyimpan.");
    },
  });

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={isEditing ? `Edit Target: ${goal?.name}` : "Buat Target Tabungan Baru"}
      subtitle="Tetapkan nominal dan tanggal target untuk memantau tabungan impian Anda."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saveMutation.isPending}>
            Batal
          </Button>
          <Button type="submit" form="goal-form" disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? "Menyimpan..."
              : isEditing
                ? "Simpan Perubahan"
                : "Buat Target"}
          </Button>
        </div>
      }
    >
      <form
        id="goal-form"
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          saveMutation.mutate();
        }}
        className="space-y-4"
      >
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[10px] border border-[var(--destructive)] bg-[var(--destructive)]/10 p-3 text-xs text-[var(--destructive)]"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Emoji Selector (symmetric 6x2 grid) */}
        <div className="space-y-1.5">
          <span className="block text-[length:var(--text-label-size,1rem)] font-[var(--text-label-weight,500)] leading-[var(--text-label-leading,1.5)] text-[var(--color-text-primary)]">
            Ikon Target
          </span>
          <div className="grid grid-cols-6 gap-2">
            {POPULAR_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setEmoji(em)}
                className={`flex h-9 items-center justify-center rounded-[8px] border text-lg transition-colors ${
                  emoji === em
                    ? "border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-on-accent)]"
                    : "border-[var(--control-border)] bg-[var(--surface)] hover:bg-[var(--card)]"
                }`}
              >
                {em}
              </button>
            ))}
          </div>
        </div>

        <TextInput
          label="Nama Target Tabungan"
          value={name}
          onChange={setName}
          placeholder="Contoh: Dana Darurat, DP Rumah"
          isRequired
          width="100%"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <RupiahInput
            label="Target Nominal (Rp)"
            value={targetAmount}
            onChange={setTargetAmount}
            placeholder="15.000.000"
            isRequired
          />

          <RupiahInput
            label="Saldo Terkumpul (Rp)"
            value={currentAmount}
            onChange={setCurrentAmount}
            placeholder="0"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DateInput
            label="Target Tanggal (Opsional)"
            value={toIsoDate(targetDate)}
            onChange={(val) => setTargetDate(val ?? "")}
            format={formatLongDateId}
            placeholder="Pilih tanggal"
            hasClear
            width="100%"
          />

          <Selector
            label="Dompet Terkait (Opsional)"
            value={walletId !== undefined ? String(walletId) : ""}
            onChange={(val) => setWalletId(val ? Number(val) : undefined)}
            width="100%"
            options={[
              { value: "", label: "Semua Dompet" },
              ...liquidWallets.map((w) => ({ value: String(w.id), label: w.name })),
            ]}
          />
        </div>

        <CheckboxInput
          label="Tandai sebagai Pos Dana Darurat (Emergency Fund)"
          description="Saldo pos ini akan otomatis dihitung ke dalam metrik ketahanan hidup (Runway Bulan)."
          value={isEmergencyFund}
          onChange={setIsEmergencyFund}
          width="100%"
        />
      </form>
    </ModalSheet>
  );
}

function ContributeModal({
  open,
  onClose,
  goal,
  wallets,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  goal: GoalDto | null;
  wallets: WalletDto[];
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const liquidWallets = useMemo(
    () => wallets.filter((w) => w.type !== "credit_card"),
    [wallets],
  );
  const [amount, setAmount] = useState("");
  const [walletId, setWalletId] = useState<number>(liquidWallets[0]?.id ?? 0);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setNote("");
    setError("");
    const preferredWallet =
      goal?.walletId && liquidWallets.some((w) => w.id === goal.walletId)
        ? goal.walletId
        : (liquidWallets[0]?.id ?? 0);
    setWalletId(preferredWallet);
  }, [open, goal, liquidWallets]);

  const parsedAmount = parsePositiveInt(amount);
  const selectedWallet = liquidWallets.find((w) => w.id === walletId);
  const isOverdraft =
    Boolean(selectedWallet) && parsedAmount > 0 && parsedAmount > (selectedWallet?.balance ?? 0);

  const contributeMutation = useMutation({
    mutationFn: async () => {
      if (!goal) return;
      if (parsedAmount <= 0) throw new Error("Nominal setoran harus lebih dari Rp 0.");
      if (parsedAmount > 2_147_483_647) {
        throw new Error("Nominal setoran maksimal Rp 2.147.483.647.");
      }
      if (!selectedWallet) throw new Error("Pilih dompet sumber dana yang valid.");
      if (parsedAmount > selectedWallet.balance) {
        throw new Error(
          `Saldo ${selectedWallet.name} tidak mencukupi (${formatRupiah(selectedWallet.balance)}).`,
        );
      }

      return api.contributeGoal(goal.id, {
        amount: parsedAmount,
        walletId: selectedWallet.id,
        note: note.trim() || undefined,
        preventOverdraft: true,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["goals"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      onSuccess(`Berhasil menyetor ${formatRupiah(parsedAmount, isMasked)} ke target ${goal?.name}`);
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Gagal menyetor.");
    },
  });

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={`Setor Tabungan: ${goal?.name}`}
      subtitle="Debit saldo dompet operasional Anda untuk dialokasikan ke pos target tabungan ini."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={contributeMutation.isPending}>
            Batal
          </Button>
          <Button
            type="submit"
            form="goal-contribute-form"
            disabled={contributeMutation.isPending || liquidWallets.length === 0 || isOverdraft}
          >
            {contributeMutation.isPending ? "Menyetor..." : "Konfirmasi Setor"}
          </Button>
        </div>
      }
    >
      <form
        id="goal-contribute-form"
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          contributeMutation.mutate();
        }}
        className="space-y-4"
      >
        {error && <Banner status="error" title={error} collapsible={false} />}

        <RupiahInput
          label="Nominal Setoran (Rp)"
          value={amount}
          onChange={setAmount}
          placeholder="0"
          isRequired
          status={
            isOverdraft && selectedWallet
              ? {
                  type: "error",
                  message: `Nominal melebihi saldo ${selectedWallet.name} (${formatRupiah(selectedWallet.balance, isMasked)}).`,
                }
              : undefined
          }
        />

        <Selector
          label="Sumber Dana (Dompet)"
          value={String(walletId)}
          onChange={(val) => {
            if (val) setWalletId(Number(val));
          }}
          width="100%"
          options={
            liquidWallets.length === 0
              ? [{ value: "0", label: "Belum ada dompet likuid aktif" }]
              : liquidWallets.map((w) => ({
                  value: String(w.id),
                  label: `${w.name} · Saldo: ${formatRupiah(w.balance, isMasked)}`,
                }))
          }
        />

        <TextInput
          label="Catatan Tambahan (Opsional)"
          value={note}
          onChange={setNote}
          placeholder="Contoh: Sisa gaji minggu ini"
          width="100%"
        />
      </form>
    </ModalSheet>
  );
}
