import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { Selector } from "@astryxdesign/core/Selector";
import { api, ApiError, type DashboardDto } from "../lib/api";
import { formatRupiah, formatShortDate, parsePositiveInt } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { budgetKeys, goalKeys } from "../lib/queryKeys";
import { RupiahInput } from "./AstryxInputs";
import { Badge, Button, ModalSheet } from "./UI";

export function ReceiveSalaryModal({
  open,
  period,
  data,
  onClose,
  onSuccess,
}: {
  open: boolean;
  period: string;
  data: DashboardDto;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formId = useId();

  const liquidWallets = useMemo(
    () => data.wallets.filter((w) => w.isActive && w.type !== "credit_card"),
    [data.wallets],
  );

  const defaultWalletId = useMemo(() => {
    if (data.settings.defaultSalaryWalletId) {
      const match = liquidWallets.find((w) => w.id === data.settings.defaultSalaryWalletId);
      if (match) return match.id;
    }
    const defaultBank = liquidWallets.find((w) => w.type === "bank");
    return defaultBank?.id ?? liquidWallets[0]?.id ?? 1;
  }, [data.settings.defaultSalaryWalletId, liquidWallets]);

  const [grossSalaryInput, setGrossSalaryInput] = useState(String(data.settings.grossSalary));
  const [selectedWalletId, setSelectedWalletId] = useState<number>(defaultWalletId);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setGrossSalaryInput(String(data.settings.grossSalary));
      setSelectedWalletId(defaultWalletId);
      setError("");
    }
  }, [open, data.settings.grossSalary, defaultWalletId]);

  const parsedGross = parsePositiveInt(grossSalaryInput);

  const previewQuery = useQuery({
    queryKey: ["salary-preview", period, parsedGross, selectedWalletId],
    queryFn: () =>
      api.getSalaryPreview({
        period,
        grossSalary: parsedGross,
        walletId: selectedWalletId,
      }),
    enabled: open && parsedGross > 0,
  });

  const preview = previewQuery.data;
  const totalPayrollDue = preview?.totalPayrollDue ?? 0;
  const netSalary = Math.max(0, parsedGross - totalPayrollDue);

  const receiveMutation = useMutation({
    mutationFn: () =>
      api.receiveSalary({
        period,
        grossSalary: parsedGross,
        walletId: selectedWalletId,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["salary-preview"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: goalKeys.all });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      onSuccess(`Gaji periode ${period} berhasil dicatat (${formatRupiah(netSalary, isMasked)})`);
      onClose();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Gagal memproses penerimaan gaji.",
      );
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (parsedGross <= 0) {
      setError("Gaji kotor harus lebih dari 0.");
      return;
    }
    if (parsedGross > 2_147_483_647) {
      setError("Nominal gaji maksimal Rp 2.147.483.647.");
      return;
    }
    receiveMutation.mutate();
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={`Terima Gaji Siklus ${period}`}
      subtitle="Catat penerimaan gaji bulanan dan lunasi potongan cicilan kantor periode ini secara otomatis."
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={receiveMutation.isPending || !preview || preview.alreadyReceived}
            isLoading={receiveMutation.isPending}
          >
            {`Catat Terima Gaji (${formatRupiah(netSalary, isMasked)})`}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {(error || previewQuery.error) && (
          <Banner
            status="error"
            title={
              error ||
              (previewQuery.error instanceof ApiError
                ? previewQuery.error.message
                : "Gagal memuat rincian gaji. Coba tutup lalu buka lagi.")
            }
            collapsible={false}
          />
        )}

        {preview?.alreadyReceived && (
          <Banner
            status="warning"
            title="Gaji periode ini sudah pernah dicatat di sistem."
            collapsible={false}
          />
        )}

        <RupiahInput
          label="Gaji Kotor (Rp)"
          value={grossSalaryInput}
          onChange={setGrossSalaryInput}
          placeholder="10.000.000"
          description="Bisa diubah bila ada tambahan bonus atau lembur pada slip gaji."
          size="lg"
        />

        <Selector
          label="Dompet Penerima Gaji"
          value={String(selectedWalletId)}
          onChange={(val) => {
            if (val) setSelectedWalletId(Number(val));
          }}
          options={liquidWallets.map((w) => ({
            value: String(w.id),
            label: `${w.name} (${w.role === "savings" ? "Tabungan" : "Harian"}) · Saldo: ${formatRupiah(w.balance, isMasked)}`,
          }))}
          width="100%"
        />

        <div className="space-y-2 rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Potongan Cicilan Kantor (Payroll)
            </span>
            <Badge tone={totalPayrollDue > 0 ? "highlight" : "soft"}>
              {totalPayrollDue > 0 ? `${preview?.payrollInstallments.length ?? 0} Cicilan` : "Rp0"}
            </Badge>
          </div>

          {preview?.payrollInstallments && preview.payrollInstallments.length > 0 ? (
            <div className="divide-y divide-[var(--color-border)] pt-1 text-xs">
              {preview.payrollInstallments.map((inst) => (
                <div key={inst.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <strong className="block text-[var(--color-text-primary)]">
                      {inst.accountName}
                    </strong>
                    <span className="text-[11px] text-[var(--color-text-secondary)]">
                      Jatuh tempo {formatShortDate(inst.dueDate)} · {inst.lender}
                    </span>
                  </div>
                  <span className="shrink-0 tabular-nums font-bold text-[var(--color-text-error)]">
                    -{formatRupiah(inst.plannedAmount, isMasked)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--color-text-secondary)]">
              Tidak ada cicilan utang kantor yang jatuh tempo pada siklus ini.
            </p>
          )}
        </div>

        <div className="rounded-[12px] border border-dashed border-[var(--color-border-emphasized)] bg-[var(--color-background-muted)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Gaji Bersih Diterima (Net)
            </span>
            <Badge tone="soft">Masuk ke Kas</Badge>
          </div>
          <p className="mt-1 tabular-nums font-mono text-2xl font-bold text-[var(--color-text-primary)]">
            {formatRupiah(netSalary, isMasked)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
            {formatRupiah(parsedGross, isMasked)} (Kotor) -{" "}
            {formatRupiah(totalPayrollDue, isMasked)} (Potongan Kantor)
          </p>
        </div>
      </form>
    </ModalSheet>
  );
}
