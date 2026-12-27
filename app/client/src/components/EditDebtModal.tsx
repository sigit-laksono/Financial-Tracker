import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { RupiahInput, toIsoDate } from "./AstryxInputs";
import {
  addMonthsToDate,
  ccCycleForDate,
  ccDueDateForCycle,
  isValidIsoDate,
} from "../../../shared/src/dates";
import type { DebtKind } from "../../../shared/src/types";
import {
  api,
  ApiError,
  type DebtAccountDto,
  type DebtsDto,
  type InstallmentDto,
  type WalletDto,
} from "../lib/api";
import {
  MAX_IDR_AMOUNT,
  formatDigitsInput,
  formatMonthTitle,
  formatRupiah,
  formatShortDate,
  parsePositiveInt,
} from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { CcFirstBillPicker } from "./CcFirstBillPicker";
import { AlertIcon, CalendarIcon } from "./Icons";
import { Badge, Button, ModalSheet } from "./UI";

interface EditableRow {
  id: number;
  monthIndex: number;
  dueDate: string;
  amount: number;
  amountInput: string;
  status: "upcoming" | "paid";
  actualAmount: number | null;
}

export function EditDebtModal({
  account,
  installments,
  wallets,
  cards = [],
  onClose,
  onSuccess,
}: {
  account: DebtAccountDto | null;
  installments: InstallmentDto[];
  wallets: WalletDto[];
  /** Card summaries carrying the resolved cut-off / payment day per card. */
  cards?: DebtsDto["cards"];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formId = useId();

  const [name, setName] = useState("");
  const [lender, setLender] = useState("");
  const [kind, setKind] = useState<DebtKind>("loan");
  const [ccWalletId, setCcWalletId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("Transfer");
  const [anchorDueDate, setAnchorDueDate] = useState("");
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [error, setError] = useState("");

  const creditCardWallets = useMemo(
    () => wallets.filter((w) => w.isActive && w.type === "credit_card"),
    [wallets],
  );

  const selectedCcWallet = useMemo(
    () => creditCardWallets.find((w) => w.id === ccWalletId) ?? creditCardWallets[0] ?? null,
    [creditCardWallets, ccWalletId],
  );

  const ccDays = useMemo(() => {
    if (!selectedCcWallet) return null;
    const card = cards.find((c) => c.walletId === selectedCcWallet.id);
    return {
      cutoffDay: card?.cutoffDay ?? selectedCcWallet.cutoffDay ?? 20,
      paymentDay: card?.paymentDay ?? selectedCcWallet.paymentDay ?? 10,
    };
  }, [cards, selectedCcWallet]);

  const prevAccountIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!account) {
      prevAccountIdRef.current = null;
      return;
    }
    if (prevAccountIdRef.current === account.id) return;
    prevAccountIdRef.current = account.id;

    setName(account.name);
    setLender(account.lender);
    setKind(account.kind);
    setPaymentMethod(account.paymentMethod);

    const activeCcList = wallets.filter((w) => w.isActive && w.type === "credit_card");
    const defaultCc =
      activeCcList.find((w) => w.id === account.walletId) ?? activeCcList[0] ?? null;
    setCcWalletId(account.walletId ?? defaultCc?.id ?? null);

    const accountRows = installments
      .filter((i) => i.accountId === account.id)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id)
      .map((item, idx) => ({
        id: item.id,
        monthIndex: idx + 1,
        dueDate: item.dueDate,
        amount: item.plannedAmount,
        amountInput: item.plannedAmount.toLocaleString("id-ID"),
        status: item.status,
        actualAmount: item.actualAmount,
      }));

    setRows(accountRows);
    const firstUpcoming = accountRows.find((r) => r.status === "upcoming") ?? accountRows[0];
    setAnchorDueDate(firstUpcoming?.dueDate ?? "");
    setError("");
  }, [account, installments, wallets]);

  const upcomingCount = rows.filter((r) => r.status === "upcoming").length;

  const handleShiftDatesFromAnchor = () => {
    if (!anchorDueDate || !isValidIsoDate(anchorDueDate)) {
      setError(
        kind === "card_installment"
          ? "Tanggal posting tidak ada di tagihan yang dipilih."
          : "Format tanggal jatuh tempo patokan tidak valid.",
      );
      return;
    }
    setError("");
    let upcomingIdx = 0;
    setRows((prev) =>
      prev.map((row) => {
        if (row.status === "paid") return row;
        const { dueDate } = addMonthsToDate(anchorDueDate, upcomingIdx);
        upcomingIdx += 1;
        return { ...row, dueDate };
      }),
    );
  };

  const handleRowDateChange = (id: number, nextDate: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, dueDate: nextDate } : r)));
  };

  const handleRowAmountChange = (id: number, raw: string) => {
    const formatted = formatDigitsInput(raw);
    const parsed = parsePositiveInt(formatted);
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, amountInput: formatted, amount: parsed } : r)),
    );
  };

  const totalEditedRemaining = useMemo(
    () =>
      rows
        .filter((r) => r.status === "upcoming")
        .reduce((sum, r) => sum + Math.max(r.amount, 0), 0),
    [rows],
  );

  const totalEditedOverall = useMemo(
    () =>
      rows.reduce(
        (sum, r) =>
          sum + (r.status === "paid" ? (r.actualAmount ?? r.amount) : Math.max(r.amount, 0)),
        0,
      ),
    [rows],
  );

  const isCardInstallment = account?.direction !== "receivable" && kind === "card_installment";
  const missingCcWallet = isCardInstallment && creditCardWallets.length === 0;

  const effectiveAvailableLimit = useMemo(() => {
    if (!isCardInstallment || !selectedCcWallet || !account) return 0;
    const alreadyCountedOnTarget =
      !account.closed &&
      account.kind === "card_installment" &&
      (account.walletId === selectedCcWallet.id ||
        (creditCardWallets.length === 1 && account.walletId === null));
    return selectedCcWallet.balance + (alreadyCountedOnTarget ? account.remainingBalance : 0);
  }, [isCardInstallment, selectedCcWallet, account, creditCardWallets.length]);

  const isCardLimitExceeded = Boolean(
    isCardInstallment &&
      !account?.closed &&
      selectedCcWallet &&
      totalEditedRemaining > effectiveAvailableLimit,
  );

  const mutation = useMutation({
    mutationFn: async () => {
      if (!account) return;
      if (!name.trim() || !lender.trim()) {
        throw new Error(
          account.direction === "receivable"
            ? "Keterangan piutang dan nama peminjam wajib diisi."
            : "Nama utang dan pemberi pinjaman wajib diisi.",
        );
      }
      if (isCardInstallment && !selectedCcWallet) {
        throw new Error("Tambahkan dompet Kartu Kredit terlebih dahulu sebelum menautkan cicilan.");
      }
      if (isCardLimitExceeded && selectedCcWallet) {
        throw new Error(
          `Sisa cicilan (${formatRupiah(totalEditedRemaining)}) melebihi sisa limit ${selectedCcWallet.name} (${formatRupiah(effectiveAvailableLimit)}).`,
        );
      }

      for (const row of rows) {
        if (row.status === "upcoming") {
          if (!isValidIsoDate(row.dueDate)) {
            throw new Error(`Tanggal jatuh tempo bulan ke-${row.monthIndex} tidak valid.`);
          }
          if (row.amount <= 0) {
            throw new Error(`Nominal cicilan bulan ke-${row.monthIndex} harus lebih dari Rp0.`);
          }
          if (row.amount > MAX_IDR_AMOUNT) {
            throw new Error(
              `Nominal cicilan bulan ke-${row.monthIndex} maksimal Rp 2.147.483.647.`,
            );
          }
        }
      }

      return api.updateDebt(account.id, {
        name: name.trim(),
        lender: lender.trim(),
        kind: account.direction === "receivable" ? "receivable" : kind,
        paymentMethod: paymentMethod.trim() || "Transfer",
        walletId: isCardInstallment ? (selectedCcWallet?.id ?? null) : null,
        installments: rows.map((r) => ({
          id: r.id,
          dueDate: r.dueDate,
          plannedAmount: r.amount,
        })),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      onSuccess("Perubahan akun utang dan jadwal cicilan berhasil disimpan");
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Gagal menyimpan.");
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    mutation.mutate();
  };

  if (!account) return null;

  const isSplitPayAccount = Boolean(account.sourceTransactionId);
  // Manual card installments are scheduled by statement (posting date inside a CC cycle).
  const ccBillDays = isCardInstallment && !isSplitPayAccount ? ccDays : null;
  const isReceivable = account.direction === "receivable";

  return (
    <ModalSheet
      open={Boolean(account)}
      onClose={onClose}
      title={
        isReceivable ? `Edit Piutang: ${account.name}` : `Edit Utang & Cicilan: ${account.name}`
      }
      subtitle="Ubah detail akun, tautkan ke kartu kredit, atau perbaiki tanggal & nominal cicilan yang belum lunas."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={mutation.isPending || missingCcWallet || isCardLimitExceeded}
          >
            {mutation.isPending ? "Menyimpan..." : "Simpan Perubahan"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <TextInput
          label={isReceivable ? "Keterangan Piutang" : "Nama Utang / Cicilan"}
          value={name}
          onChange={setName}
          width="100%"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextInput
            label={isReceivable ? "Peminjam" : "Pemberi Pinjaman"}
            value={lender}
            onChange={setLender}
            width="100%"
          />

          {isReceivable ? (
            <TextInput
              label="Jenis"
              value="Piutang Pribadi / Talangan"
              onChange={() => {}}
              isDisabled
              width="100%"
            />
          ) : (
            <Selector
              label="Jenis"
              value={kind}
              isDisabled={isSplitPayAccount}
              width="100%"
              onChange={(val) => {
                if (!val) return;
                const nextKind = val as DebtKind;
                setKind(nextKind);
                if (
                  nextKind === "card_installment" &&
                  selectedCcWallet &&
                  lender === account.lender &&
                  !account.walletId
                ) {
                  setPaymentMethod("Tagihan kartu");
                }
              }}
              options={[
                { value: "loan", label: "Pinjaman Tunai" },
                { value: "card_installment", label: "Cicilan Kartu Kredit" },
                { value: "payroll", label: "Potongan Gaji Kantor" },
              ]}
            />
          )}
        </div>

        {/* Link / Change Credit Card for card_installment */}
        {isCardInstallment && (
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3.5">
            {missingCcWallet ? (
              <Banner
                status="error"
                title="Belum ada dompet Kartu Kredit aktif."
                description="Tambahkan dompet Kartu Kredit di menu Dompet terlebih dahulu agar cicilan ini bisa ditautkan."
                collapsible={false}
              />
            ) : (
              <>
                <Selector
                  label="Kartu Kredit Penanggung Cicilan"
                  value={selectedCcWallet?.id !== undefined ? String(selectedCcWallet.id) : ""}
                  isDisabled={isSplitPayAccount}
                  width="100%"
                  onChange={(val) => {
                    if (!val) return;
                    const nextId = Number(val);
                    const nextCard = creditCardWallets.find((w) => w.id === nextId);
                    setCcWalletId(nextId);
                    if (nextCard && (!account.walletId || lender === selectedCcWallet?.name)) {
                      setLender(nextCard.name);
                    }
                  }}
                  options={creditCardWallets.map((w) => ({
                    value: String(w.id),
                    label: `${w.name} — Sisa Limit: ${formatRupiah(w.balance, isMasked)} (dari ${formatRupiah(w.creditLimit ?? 0, isMasked)})`,
                  }))}
                />
                {selectedCcWallet && (
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-[10px] bg-[var(--card)] px-3 py-2 border border-dashed border-[var(--border)]">
                      <span className="text-[var(--muted-foreground)] block">
                        Kapasitas Limit Tersedia
                      </span>
                      <strong className="font-mono text-xs text-[var(--foreground)]">
                        {formatRupiah(effectiveAvailableLimit, isMasked)}
                      </strong>
                    </div>
                    <div className="rounded-[10px] bg-[var(--card)] px-3 py-2 border border-dashed border-[var(--border)]">
                      <span className="text-[var(--muted-foreground)] block">
                        Sisa Limit Setelah Simpan
                      </span>
                      <strong
                        className={`font-mono text-xs ${
                          isCardLimitExceeded
                            ? "text-[var(--color-text-error)]"
                            : "text-[var(--color-text-success)]"
                        }`}
                      >
                        {formatRupiah(
                          Math.max(0, effectiveAvailableLimit - totalEditedRemaining),
                          isMasked,
                        )}
                      </strong>
                    </div>
                  </div>
                )}
                {isCardLimitExceeded && selectedCcWallet && (
                  <div className="flex items-start gap-2 rounded-[12px] border border-[var(--color-border-error)]/40 bg-[var(--color-error-muted)]/40 p-2.5 text-xs text-[var(--color-on-error-muted)]">
                    <AlertIcon className="w-4 h-4 shrink-0 mt-0.5 text-[var(--color-text-error)]" />
                    <span>
                      Sisa cicilan ({formatRupiah(totalEditedRemaining, isMasked)}) melebihi
                      kapasitas limit {selectedCcWallet.name} (
                      {formatRupiah(effectiveAvailableLimit, isMasked)}).
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <TextInput
          label="Metode Bayar"
          value={paymentMethod}
          onChange={setPaymentMethod}
          width="100%"
        />

        {/* Installment Schedule Editor (Preserves Custom Amounts when shifting dates!) */}
        {rows.length > 0 && (
          <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-xs font-bold text-[var(--foreground)]">
                  Jadwal Angsuran ({rows.length} Bulan)
                </span>
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  {ccBillDays
                    ? "Ubah tagihan atau nominal per bulan tanpa kehilangan custom cicilan."
                    : "Ubah tanggal jatuh tempo atau nominal per bulan tanpa kehilangan custom cicilan."}
                </span>
              </div>
              <strong className="font-mono text-xs text-[var(--primary)]">
                Total: {formatRupiah(totalEditedOverall, isMasked)}
              </strong>
            </div>

            {upcomingCount > 0 && ccBillDays && (
              <div className="rounded-[12px] border border-[var(--border)] bg-[var(--card)] p-2.5 space-y-2">
                <CcFirstBillPicker
                  key={`${account.id}-${selectedCcWallet?.id}-${ccBillDays.cutoffDay}`}
                  id="edit-debt-anchor-date"
                  label="Geser jadwal belum lunas mulai tagihan"
                  value={anchorDueDate}
                  onChange={setAnchorDueDate}
                  cutoffDay={ccBillDays.cutoffDay}
                  paymentDay={ccBillDays.paymentDay}
                  labelClass="block text-[11px] font-bold text-[var(--muted-foreground)]"
                  selectClass="h-11 w-full rounded-[10px] bg-[var(--surface)] border border-[var(--control-border)] px-3 text-xs font-semibold text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleShiftDatesFromAnchor}
                  className="min-h-[44px] w-full px-3 text-xs font-bold"
                >
                  Geser Jadwal (Nominal Tetap)
                </Button>
              </div>
            )}
            {upcomingCount > 0 && !ccBillDays && (
              <div className="rounded-[12px] border border-[var(--border)] bg-[var(--card)] p-2.5 space-y-2">
                <label
                  htmlFor="edit-debt-anchor-date"
                  className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted-foreground)]"
                >
                  <CalendarIcon className="w-3.5 h-3.5 text-[var(--primary)]" />
                  <span>Geser Semua Jatuh Tempo Belum Lunas Mulai Tanggal:</span>
                </label>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[160px] flex-1">
                    <DateInput
                      label="Geser jadwal mulai tanggal"
                      isLabelHidden
                      value={toIsoDate(anchorDueDate)}
                      onChange={(val) => setAnchorDueDate(val ?? "")}
                      size="sm"
                      width="100%"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleShiftDatesFromAnchor}
                  >
                    Geser Tanggal (Nominal Tetap)
                  </Button>
                </div>
              </div>
            )}

            <div className="max-h-60 overflow-y-auto space-y-2 pr-1 pt-1 border-t border-[var(--border)]">
              {rows.map((row) => {
                const isPaid = row.status === "paid";
                return (
                  <div
                    key={row.id}
                    className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-[10px] border ${
                      isPaid
                        ? "bg-[var(--surface)] border-[var(--border)] opacity-80"
                        : "bg-[var(--card)] border-[var(--border)]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface)] text-[10px] font-extrabold text-[var(--foreground)] shrink-0">
                        {row.monthIndex}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--foreground)]">
                            Bulan ke-{row.monthIndex}
                          </span>
                          <Badge tone={isPaid ? "soft" : "neutral"}>
                            {isPaid ? "Lunas" : "Belum Lunas"}
                          </Badge>
                          {ccBillDays && isValidIsoDate(row.dueDate) && (
                            <span className="text-[10px] font-semibold text-[var(--primary)]">
                              · Tagihan{" "}
                              {formatMonthTitle(ccCycleForDate(row.dueDate, ccBillDays.cutoffDay))}{" "}
                              · jatuh tempo{" "}
                              {formatShortDate(
                                ccDueDateForCycle(
                                  ccCycleForDate(row.dueDate, ccBillDays.cutoffDay),
                                  ccBillDays.cutoffDay,
                                  ccBillDays.paymentDay,
                                ),
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                      <div className="w-36">
                        <DateInput
                          label={
                            ccBillDays
                              ? `Tanggal posting cicilan bulan ke-${row.monthIndex}`
                              : `Tanggal jatuh tempo bulan ke-${row.monthIndex}`
                          }
                          isLabelHidden
                          isDisabled={isPaid}
                          value={toIsoDate(row.dueDate)}
                          onChange={(val) => handleRowDateChange(row.id, val ?? "")}
                          size="sm"
                          width="100%"
                        />
                      </div>
                      <div className="w-36">
                        <RupiahInput
                          label={`Nominal bulan ke-${row.monthIndex}`}
                          isLabelHidden
                          isDisabled={isPaid}
                          value={
                            isPaid ? String(row.actualAmount ?? row.amount) : row.amountInput
                          }
                          onChange={(val) => handleRowAmountChange(row.id, val)}
                          size="sm"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && <Banner status="error" title={error} collapsible={false} />}
      </form>
    </ModalSheet>
  );
}
