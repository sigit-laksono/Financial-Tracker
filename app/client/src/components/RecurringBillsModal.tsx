import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { IconButton } from "@astryxdesign/core/IconButton";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError, type CategoryDto, type RecurringRuleDto, type WalletDto } from "../lib/api";
import { MAX_IDR_AMOUNT, formatRupiah, parsePositiveInt } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { RupiahInput } from "./AstryxInputs";
import { EditIcon, TrashIcon } from "./Icons";
import { Badge, Button, ModalSheet } from "./UI";

export function RecurringBillsModal({
  open,
  onClose,
  categories,
  wallets,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  categories: CategoryDto[];
  wallets: WalletDto[];
  onToast?: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formRef = useRef<HTMLFormElement>(null);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === "expense" && !c.isArchived),
    [categories],
  );
  const activeWallets = useMemo(() => wallets.filter((w) => w.isActive), [wallets]);

  const defaultCategory = useMemo(
    () =>
      expenseCategories.find((c) => c.name === "Internet")?.name ??
      expenseCategories[0]?.name ??
      "",
    [expenseCategories],
  );
  const defaultWalletId = activeWallets[0]?.id ?? 0;

  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(defaultCategory);
  const [walletId, setWalletId] = useState<number>(defaultWalletId);
  const [dueDay, setDueDay] = useState<number>(10);
  const [formError, setFormError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setEditingId(null);
    setMerchant("");
    setAmount("");
    setCategory(defaultCategory);
    setWalletId(defaultWalletId);
    setDueDay(10);
    setFormError("");
  }, [open, defaultCategory, defaultWalletId]);

  const { data: rulesData, isLoading } = useQuery({
    queryKey: ["recurring-rules"],
    queryFn: () => api.getRecurringRules(),
    enabled: open,
  });

  const invalidateRecurring = async () => {
    await queryClient.invalidateQueries({ queryKey: ["recurring-rules"] });
    await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const resetForm = () => {
    setEditingId(null);
    setMerchant("");
    setAmount("");
    setCategory(defaultCategory);
    setWalletId(defaultWalletId);
    setDueDay(10);
    setFormError("");
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmedMerchant = merchant.trim();
      const parsedAmount = parsePositiveInt(amount);

      if (!trimmedMerchant) throw new Error("Nama tagihan atau layanan wajib diisi.");
      if (parsedAmount <= 0) throw new Error("Nominal bulanan harus lebih dari Rp0.");
      if (parsedAmount > MAX_IDR_AMOUNT) throw new Error("Nominal bulanan maksimal Rp 2.147.483.647.");
      if (!category) throw new Error("Pilih kategori pengeluaran terlebih dahulu.");
      if (!walletId) throw new Error("Pilih dompet pembayar terlebih dahulu.");
      if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
        throw new Error("Tanggal jatuh tempo harus antara 1 sampai 28.");
      }

      if (editingId !== null) {
        return api.updateRecurringRule(editingId, {
          merchant: trimmedMerchant,
          amount: parsedAmount,
          category,
          walletId,
          dueDay,
        });
      }

      return api.createRecurringRule({
        merchant: trimmedMerchant,
        amount: parsedAmount,
        category,
        walletId,
        dueDay,
        isActive: true,
      });
    },
    onSuccess: async () => {
      const wasEditing = editingId !== null;
      await invalidateRecurring();
      resetForm();
      onToast?.(
        wasEditing ? "Tagihan rutin berhasil diperbarui" : "Tagihan rutin berhasil ditambahkan",
      );
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Gagal menyimpan tagihan rutin.";
      setFormError(msg);
      onToast?.(msg);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      api.updateRecurringRule(id, { isActive }),
    onSuccess: async (_res, vars) => {
      await invalidateRecurring();
      onToast?.(vars.isActive ? "Tagihan rutin diaktifkan" : "Tagihan rutin dijeda");
    },
    onError: (err) => {
      onToast?.(err instanceof ApiError ? err.message : "Gagal memperbarui status tagihan.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteRecurringRule(id),
    onSuccess: async (_res, deletedId) => {
      await invalidateRecurring();
      if (editingId === deletedId) resetForm();
      onToast?.("Tagihan rutin dihapus");
    },
    onError: (err) => {
      onToast?.(err instanceof ApiError ? err.message : "Gagal menghapus tagihan rutin.");
    },
  });

  const startEdit = (rule: RecurringRuleDto) => {
    setEditingId(rule.id);
    setMerchant(rule.merchant);
    setAmount(String(rule.amount));
    setCategory(rule.category);
    setWalletId(rule.walletId);
    setDueDay(rule.dueDay);
    setFormError("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const rules = rulesData?.rules ?? [];

  const categoryOptions = useMemo(() => {
    if (!category || expenseCategories.some((c) => c.name === category)) {
      return expenseCategories;
    }
    return [
      ...expenseCategories,
      {
        id: -1,
        name: category,
        type: "expense" as const,
        isMandatory: false,
        color: "#64748b",
        sortOrder: 999,
        isArchived: false,
      },
    ];
  }, [category, expenseCategories]);

  const walletOptions = useMemo(() => {
    if (!walletId || activeWallets.some((w) => w.id === walletId)) return activeWallets;
    const existing = wallets.find((w) => w.id === walletId);
    return existing ? [...activeWallets, existing] : activeWallets;
  }, [walletId, activeWallets, wallets]);

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      size="lg"
      title="Kelola Tagihan Rutin"
      subtitle="Atur tagihan bulanan otomatis seperti WiFi, listrik, atau langganan."
      footer={
        <div className="flex items-center justify-end">
          <Button variant="secondary" onClick={onClose}>
            Tutup
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <section aria-label="Daftar tagihan rutin" className="space-y-2.5">
          {isLoading ? (
            <div className="space-y-2 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-background-muted)] p-4">
              <Skeleton width="60%" height={18} radius={2} index={0} />
              <Skeleton width="100%" height={14} radius={2} index={1} />
            </div>
          ) : rules.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] px-4 py-3.5 text-xs text-[var(--color-text-secondary)]">
              Belum ada tagihan rutin terdaftar. Tambahkan melalui formulir di bawah.
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border)] overflow-hidden rounded-[12px] border border-[var(--color-border)] bg-[var(--color-background-muted)]">
              {rules.map((rule) => {
                const walletName =
                  rule.walletName ?? wallets.find((w) => w.id === rule.walletId)?.name ?? "Dompet";
                const isEditingThis = editingId === rule.id;

                return (
                  <div
                    key={rule.id}
                    className={`flex flex-wrap items-center justify-between gap-3 p-3.5 transition-colors ${
                      isEditingThis ? "bg-[var(--color-accent-muted)]" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="truncate text-sm font-bold text-[var(--color-text-primary)]">
                          {rule.merchant}
                        </strong>
                        <Badge tone="neutral">{rule.category}</Badge>
                        <Badge tone={rule.isActive ? "soft" : "highlight"}>
                          {rule.isActive ? "Aktif" : "Dijeda"}
                        </Badge>
                        {isEditingThis && <Badge tone="primary">Sedang Diedit</Badge>}
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          Tgl {rule.dueDay}
                        </span>{" "}
                        · {walletName}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 tabular-nums font-mono text-sm font-bold text-[var(--color-text-primary)]">
                        {formatRupiah(rule.amount, isMasked)}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={toggleMutation.isPending}
                        onClick={() =>
                          toggleMutation.mutate({ id: rule.id, isActive: !rule.isActive })
                        }
                      >
                        {rule.isActive ? "Pause" : "Aktifkan"}
                      </Button>
                      <IconButton
                        label={`Edit tagihan ${rule.merchant}`}
                        variant="secondary"
                        size="sm"
                        icon={<EditIcon className="w-4 h-4" />}
                        onClick={() => startEdit(rule)}
                      />
                      <IconButton
                        label={`Hapus tagihan ${rule.merchant}`}
                        variant="ghost"
                        size="sm"
                        isDisabled={deleteMutation.isPending}
                        icon={<TrashIcon className="w-4 h-4 text-[var(--color-text-error)]" />}
                        onClick={() => deleteMutation.mutate(rule.id)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <form
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            setFormError("");
            saveMutation.mutate();
          }}
          className="space-y-3.5 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-background-muted)] p-4 sm:p-5"
        >
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
            {editingId !== null ? "Edit Tagihan Rutin" : "Tambah Tagihan Rutin"}
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextInput
              label="Nama Tagihan / Layanan"
              value={merchant}
              onChange={setMerchant}
              placeholder="Contoh: Spotify, WiFi"
              width="100%"
            />

            <RupiahInput
              label="Nominal Bulanan (Rp)"
              value={amount}
              onChange={setAmount}
              placeholder="150.000"
            />

            <Selector
              label="Kategori"
              value={category}
              onChange={(val) => {
                if (val) setCategory(val);
              }}
              width="100%"
              options={categoryOptions.map((c) => ({ value: c.name, label: c.name }))}
            />

            <div className="grid grid-cols-2 gap-2">
              <Selector
                label="Dompet Pembayar"
                value={String(walletId)}
                onChange={(val) => {
                  if (val) setWalletId(Number(val));
                }}
                width="100%"
                options={walletOptions.map((w) => ({ value: String(w.id), label: w.name }))}
              />

              <NumberInput
                label="Tgl Tempo (1-28)"
                value={dueDay}
                onChange={(val) => setDueDay(Math.max(1, Math.min(28, Math.round(val || 1))))}
                min={1}
                max={28}
                isIntegerOnly
                hasNumberSteppers
                width="100%"
              />
            </div>
          </div>

          {formError && <Banner status="error" title={formError} collapsible={false} />}

          <div className="flex flex-col-reverse gap-2 border-t border-[var(--color-border)] pt-3 sm:flex-row sm:items-center">
            {editingId !== null && (
              <Button variant="secondary" onClick={resetForm}>
                Batal Edit
              </Button>
            )}
            <Button
              type="submit"
              disabled={
                saveMutation.isPending || categoryOptions.length === 0 || walletOptions.length === 0
              }
              isLoading={saveMutation.isPending}
              className="w-full sm:ml-auto sm:w-auto"
            >
              {editingId !== null ? "Simpan Perubahan" : "Tambah Tagihan"}
            </Button>
          </div>
        </form>
      </div>
    </ModalSheet>
  );
}
