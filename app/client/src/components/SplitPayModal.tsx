import { useEffect, useId, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError } from "../lib/api";
import {
  formatMonthTitle,
  formatRupiah,
  jakartaToday,
  MAX_IDR_AMOUNT,
  parsePositiveInt,
  shiftMonth,
} from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { budgetKeys, goalKeys } from "../lib/queryKeys";
import { RupiahInput } from "./AstryxInputs";
import { Badge, Button, ModalSheet } from "./UI";

export type SplitPayTarget = {
  id: number;
  merchant: string;
  amount: number;
  transactionDate: string;
};

const MONTHS_ID = [
  { value: "01", label: "Januari" },
  { value: "02", label: "Februari" },
  { value: "03", label: "Maret" },
  { value: "04", label: "April" },
  { value: "05", label: "Mei" },
  { value: "06", label: "Juni" },
  { value: "07", label: "Juli" },
  { value: "08", label: "Agustus" },
  { value: "09", label: "September" },
  { value: "10", label: "Oktober" },
  { value: "11", label: "November" },
  { value: "12", label: "Desember" },
];

export function SplitPayModal({
  target,
  onClose,
  onSuccess,
}: {
  target: SplitPayTarget | null;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formId = useId();
  const [name, setName] = useState("");
  const [count, setCount] = useState(6);
  const [amountInput, setAmountInput] = useState("");
  const [firstPeriod, setFirstPeriod] = useState(() => shiftMonth(jakartaToday().slice(0, 7), 1));
  const [error, setError] = useState("");

  useEffect(() => {
    if (!target) return;
    setName(`${target.merchant} (Cicilan)`);
    setCount(6);
    setAmountInput(String(Math.ceil(target.amount / 6)));
    setFirstPeriod(shiftMonth(target.transactionDate.slice(0, 7), 1));
    setError("");
  }, [target]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!target) return;
      const installmentAmount = parsePositiveInt(amountInput);
      if (!Number.isInteger(count) || count < 2 || count > 60) {
        throw new Error("Tenor harus antara 2 sampai 60 bulan.");
      }
      if (installmentAmount <= 0) {
        throw new Error("Nominal cicilan per bulan harus lebih dari Rp0.");
      }
      if (installmentAmount > MAX_IDR_AMOUNT) {
        throw new Error(`Nominal cicilan maksimal ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      }
      if (count * installmentAmount > MAX_IDR_AMOUNT) {
        throw new Error(`Total nilai cicilan maksimal ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      }
      return api.convertToSplitPay(target.id, {
        name: name.trim() || undefined,
        installmentCount: count,
        installmentAmount,
        firstPeriod,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: goalKeys.all });
      onSuccess("Transaksi berhasil diubah menjadi cicilan bulanan");
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Gagal konversi.");
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    mutation.mutate();
  };

  const totalConverted = count * parsePositiveInt(amountInput);
  const selectedYear = firstPeriod.slice(0, 4) || jakartaToday().slice(0, 4);
  const selectedMonth = firstPeriod.slice(5, 7) || "01";
  const currentYearNum = Number(jakartaToday().slice(0, 4));
  const yearOptions = Array.from(
    new Set([
      currentYearNum - 1,
      currentYearNum,
      currentYearNum + 1,
      currentYearNum + 2,
      Number(selectedYear),
    ]),
  ).sort((a, b) => a - b);
  const formattedPeriod = /^\d{4}-\d{2}$/.test(firstPeriod) ? formatMonthTitle(firstPeriod) : "-";

  return (
    <ModalSheet
      open={Boolean(target)}
      onClose={onClose}
      title="Ubah Jadi Cicilan Bulanan"
      subtitle={
        target
          ? `${target.merchant} (${formatRupiah(target.amount, isMasked)}) akan dikeluarkan dari tagihan penuh siklus ini dan dipecah bertahap.`
          : undefined
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending} isLoading={mutation.isPending}>
            Konfirmasi Ubah ke Cicilan
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <TextInput
          label="Nama Akun Cicilan"
          value={name}
          onChange={setName}
          placeholder="Contoh: Cicilan Laptop"
          width="100%"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberInput
            label="Tenor (Bulan)"
            value={count}
            onChange={(next) => {
              const safe = Math.max(2, Math.min(60, Math.round(next || 2)));
              setCount(safe);
              if (target) {
                setAmountInput(String(Math.ceil(target.amount / safe)));
              }
            }}
            min={2}
            max={60}
            isIntegerOnly
            hasNumberSteppers
            width="100%"
          />

          <RupiahInput
            label="Cicilan / Bulan (Rp)"
            value={amountInput}
            onChange={setAmountInput}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-primary)]">
              Mulai Tagihan Bulan
            </span>
            <Badge tone="info">{formattedPeriod}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Selector
              label="Bulan tagihan pertama"
              isLabelHidden
              value={selectedMonth}
              onChange={(val) => {
                if (val) setFirstPeriod(`${selectedYear}-${val}`);
              }}
              options={MONTHS_ID}
              width="100%"
            />
            <Selector
              label="Tahun tagihan pertama"
              isLabelHidden
              value={selectedYear}
              onChange={(val) => {
                if (val) setFirstPeriod(`${val}-${selectedMonth}`);
              }}
              options={yearOptions.map((y) => ({ value: String(y), label: String(y) }))}
              width="100%"
            />
          </div>
        </div>

        <div className="space-y-1.5 rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] p-3.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Total Pokok + Bunga Cicilan
            </span>
            <strong className="tabular-nums font-mono font-bold text-[var(--color-text-primary)]">
              {formatRupiah(totalConverted, isMasked)}
            </strong>
          </div>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Angsuran pertama dimulai pada{" "}
            <strong className="text-[var(--color-text-primary)]">{formattedPeriod}</strong>.
          </p>
        </div>

        {error && <Banner status="error" title={error} collapsible={false} />}
      </form>
    </ModalSheet>
  );
}
