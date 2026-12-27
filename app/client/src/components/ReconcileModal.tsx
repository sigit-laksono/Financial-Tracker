import { useEffect, useId, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError, type WalletDto } from "../lib/api";
import { formatRupiah, jakartaToday, parseSignedInt } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { budgetKeys, goalKeys } from "../lib/queryKeys";
import { RupiahInput } from "./AstryxInputs";
import { Button, ModalSheet } from "./UI";

export function ReconcileModal({
  wallet,
  onClose,
  onSuccess,
}: {
  wallet: WalletDto | null;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formId = useId();
  const [actualInput, setActualInput] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!wallet) return;
    setActualInput(String(wallet.balance));
    setNote("");
    setError("");
  }, [wallet]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!wallet) return;
      if (actualInput.trim() === "" || actualInput.trim() === "-") {
        throw new Error("Masukkan saldo aktual yang valid.");
      }
      const actualBalance = parseSignedInt(actualInput);
      if (Math.abs(actualBalance) > 2_147_483_647) {
        throw new Error("Nominal saldo maksimal Rp 2.147.483.647.");
      }
      return api.reconcileWallet(wallet.id, {
        actualBalance,
        date: jakartaToday(),
        note: note.trim() || undefined,
      });
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: goalKeys.all });
      if (res?.adjusted) {
        onSuccess(`Saldo ${wallet?.name} disesuaikan (${formatRupiah(res.delta, isMasked)})`);
      } else {
        onSuccess(`Saldo ${wallet?.name} sudah sesuai`);
      }
      onClose();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : "Gagal menyesuaikan saldo.",
      );
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    mutation.mutate();
  };

  const actualValue = parseSignedInt(actualInput);
  const delta = wallet ? actualValue - wallet.balance : 0;

  return (
    <ModalSheet
      open={Boolean(wallet)}
      onClose={onClose}
      title={wallet ? `Cocokkan Saldo ${wallet.name}` : "Cocokkan Saldo"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending} isLoading={mutation.isPending}>
            {delta === 0
              ? "Saldo Sudah Sesuai"
              : `Sesuaikan (${delta > 0 ? `+${formatRupiah(delta, isMasked)}` : formatRupiah(delta, isMasked)})`}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] p-3.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Saldo di Aplikasi
            </span>
            <strong className="tabular-nums font-mono text-base font-bold text-[var(--color-text-primary)]">
              {formatRupiah(wallet?.balance ?? 0, isMasked)}
            </strong>
          </div>
        </div>

        <RupiahInput
          label="Saldo di M-Banking Sekarang"
          value={actualInput}
          onChange={setActualInput}
          allowNegative
          size="lg"
        />

        <TextInput
          label="Catatan (Opsional)"
          value={note}
          onChange={setNote}
          placeholder="Contoh: Cek mutasi m-banking"
          width="100%"
        />

        <div className="space-y-1 rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] p-3.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Selisih
            </span>
            <strong className="tabular-nums font-mono text-base font-bold text-[var(--color-text-primary)]">
              {delta > 0 ? `+${formatRupiah(delta, isMasked)}` : formatRupiah(delta, isMasked)}
            </strong>
          </div>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {delta === 0
              ? "Sudah cocok."
              : delta > 0
                ? "Saldo m-banking lebih tinggi."
                : "Saldo m-banking lebih rendah."}
          </p>
        </div>

        {error && <Banner status="error" title={error} collapsible={false} />}
      </form>
    </ModalSheet>
  );
}
