import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Card } from "@astryxdesign/core/Card";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { Selector } from "@astryxdesign/core/Selector";
import { RupiahInput } from "../../components/AstryxInputs";
import { Button } from "../../components/UI";
import { api, ApiError, type DashboardDto } from "../../lib/api";
import { formatRupiah, parsePositiveInt } from "../../lib/format";
import { budgetKeys } from "../../lib/queryKeys";
import { usePrivacyMode } from "../../lib/usePrivacyMode";

export function CycleBudgetTab({
  data,
  onToast,
}: {
  data: DashboardDto;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();

  const [grossSalary, setGrossSalary] = useState(String(data.settings.grossSalary));
  const [payrollDeduction, setPayrollDeduction] = useState(String(data.settings.payrollDeduction));
  const [netSalary, setNetSalary] = useState(String(data.settings.netSalary));
  const [cycleType, setCycleType] = useState<"monthly" | "gajian">(
    data.settings.gajianStartDay === 1 ? "monthly" : "gajian",
  );
  const [gajianStartDay, setGajianStartDay] = useState(data.settings.gajianStartDay);
  const [defaultSalaryWalletId, setDefaultSalaryWalletId] = useState<number | null>(
    data.settings.defaultSalaryWalletId ?? null,
  );

  useEffect(() => {
    setGrossSalary(String(data.settings.grossSalary));
    setPayrollDeduction(String(data.settings.payrollDeduction));
    setNetSalary(String(data.settings.netSalary));
    setCycleType(data.settings.gajianStartDay === 1 ? "monthly" : "gajian");
    setGajianStartDay(data.settings.gajianStartDay);
    setDefaultSalaryWalletId(data.settings.defaultSalaryWalletId ?? null);
  }, [data.settings]);

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    await queryClient.invalidateQueries({ queryKey: ["wallets"] });
    await queryClient.invalidateQueries({ queryKey: ["budgets"] });
    await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
    await queryClient.invalidateQueries({ queryKey: ["goals"] });
    await queryClient.invalidateQueries({ queryKey: ["salary-preview"] });
  };

  const settingsMutation = useMutation({
    mutationFn: () => {
      const parsedGross = parsePositiveInt(grossSalary);
      const parsedDeduction = parsePositiveInt(payrollDeduction);
      const parsedNet = parsePositiveInt(netSalary);
      if (
        parsedGross > 2_147_483_647 ||
        parsedDeduction > 2_147_483_647 ||
        parsedNet > 2_147_483_647
      ) {
        throw new Error("Nominal gaji maksimal Rp 2.147.483.647.");
      }
      return api.updateSettings({
        grossSalary: parsedGross,
        payrollDeduction: parsedDeduction,
        netSalary: parsedNet,
        gajianStartDay: cycleType === "monthly" ? 1 : gajianStartDay,
        defaultSalaryWalletId: defaultSalaryWalletId || null,
      });
    },
    onSuccess: async () => {
      await invalidateAll();
      onToast("Pengaturan gaji & siklus disimpan");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal menyimpan pengaturan.");
    },
  });

  const activeLiquidWallets = data.wallets.filter((w) => w.isActive && w.type !== "credit_card");

  return (
    <Card variant="default" padding={5}>
      <div className="space-y-5">
        <div>
          <h2 className="text-base font-bold text-[var(--color-text-primary)]">
            Aturan Gaji &amp; Siklus Anggaran
          </h2>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Tentukan bagaimana periode anggaran bulanan Anda dihitung (Bulan Kalender atau Siklus
            Gajian).
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            settingsMutation.mutate();
          }}
          className="space-y-5"
        >
          <div className="space-y-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--surface)] p-4">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Mode Siklus Anggaran Utama
            </span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SelectableCard
                label="Bulanan Kalender (Tgl 1 - Akhir Bulan)"
                isSelected={cycleType === "monthly"}
                onChange={(selected) => {
                  if (selected) {
                    setCycleType("monthly");
                    setGajianStartDay(1);
                  }
                }}
              >
                <div className="space-y-1">
                  <span className="block text-sm font-bold text-[var(--color-text-primary)]">
                    Bulanan Kalender (Tgl 1 - Akhir Bulan)
                  </span>
                  <span className="block text-xs leading-relaxed text-[var(--color-text-secondary)]">
                    Anggaran dihitung per 1 bulan kalender (contoh: 1 Okt s/d 31 Okt). Cocok untuk
                    pebisnis atau penghasilan awal bulan.
                  </span>
                </div>
              </SelectableCard>

              <SelectableCard
                label="Siklus Gajian (Payroll Cycle)"
                isSelected={cycleType === "gajian"}
                onChange={(selected) => {
                  if (selected) {
                    setCycleType("gajian");
                    if (gajianStartDay === 1) {
                      setGajianStartDay(25);
                    }
                  }
                }}
              >
                <div className="space-y-1">
                  <span className="block text-sm font-bold text-[var(--color-text-primary)]">
                    Siklus Gajian (Payroll Cycle)
                  </span>
                  <span className="block text-xs leading-relaxed text-[var(--color-text-secondary)]">
                    Anggaran dihitung dari tanggal gajian bulan ini s/d H-1 gajian berikutnya
                    (contoh: 25 Okt s/d 24 Nov).
                  </span>
                </div>
              </SelectableCard>
            </div>

            {cycleType === "gajian" && (
              <div className="pt-1 sm:w-1/2">
                <NumberInput
                  label="Tanggal Gajian Setiap Bulan (1 - 28)"
                  value={gajianStartDay}
                  onChange={(val) => setGajianStartDay(Math.max(1, Math.min(28, Math.round(val || 1))))}
                  min={1}
                  max={28}
                  isIntegerOnly
                  hasNumberSteppers
                  description={
                    gajianStartDay === 1
                      ? "Periode aktif berjalan dari tanggal 1 sampai akhir bulan."
                      : `Periode aktif berjalan dari tanggal ${gajianStartDay} bulan ini sampai tanggal ${gajianStartDay - 1} bulan berikutnya.`
                  }
                  width="100%"
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <RupiahInput
                label="Gaji Kotor (Rp)"
                value={grossSalary}
                onChange={setGrossSalary}
              />
              <RupiahInput
                label="Potongan Kantor (Rp)"
                value={payrollDeduction}
                onChange={setPayrollDeduction}
              />
              <RupiahInput
                label="Gaji Bersih / Take-Home Pay (Rp)"
                value={netSalary}
                onChange={setNetSalary}
              />
            </div>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Dipakai sebagai nilai default saat mencatat pemasukan lewat tombol Catat Gajian.
            </p>
          </div>

          <Selector
            label="Dompet Penerima Gaji Default"
            value={defaultSalaryWalletId !== null ? String(defaultSalaryWalletId) : ""}
            onChange={(val) => setDefaultSalaryWalletId(val ? Number(val) : null)}
            width="100%"
            options={[
              { value: "", label: "Otomatis (Dompet Bank Utama)" },
              ...activeLiquidWallets.map((w) => ({
                value: String(w.id),
                label: `${w.name} (${w.role === "savings" ? "Tabungan" : "Harian"}) · Saldo: ${formatRupiah(w.balance, isMasked)}`,
              })),
            ]}
          />

          <div className="flex border-t border-[var(--color-border)] pt-3">
            <Button
              type="submit"
              disabled={settingsMutation.isPending}
              isLoading={settingsMutation.isPending}
              className="w-full sm:ml-auto sm:w-auto"
            >
              Simpan Aturan Gaji &amp; Siklus
            </Button>
          </div>
        </form>
      </div>
    </Card>
  );
}
