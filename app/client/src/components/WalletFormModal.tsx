import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { RupiahInput } from "./AstryxInputs";
import type {
  AccountGroup,
  WalletProvider,
  WalletRole,
  WalletType,
} from "../../../shared/src/types";
import { api, ApiError, type WalletDto } from "../lib/api";
import {
  formatRupiah,
  formatSignedDigitsInput,
  parsePositiveInt,
  parseSignedInt,
} from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { budgetKeys } from "../lib/queryKeys";
import { AlertIcon, TrashIcon } from "./Icons";
import { Button, ModalSheet } from "./UI";

const MAX_IDR_AMOUNT = 2_147_483_647;

export type WalletUiType = "bank" | "ewallet" | "credit_card" | "paylater" | "cash";
// Backwards compatibility alias
export type BudggtWalletType = WalletUiType;

interface ProviderItem {
  id: WalletProvider;
  name: string;
  color: string;
}

const WALLET_UI_TYPES: { id: WalletUiType; label: string }[] = [
  { id: "bank", label: "Bank" },
  { id: "ewallet", label: "E-Wallet" },
  { id: "credit_card", label: "Kartu Kredit" },
  { id: "paylater", label: "PayLater" },
  { id: "cash", label: "Tunai" },
];

const BANK_PROVIDERS: ProviderItem[] = [
  { id: "bca", name: "BCA", color: "#00529C" },
  { id: "mandiri", name: "Bank Mandiri", color: "#003D79" },
  { id: "bri", name: "BRI", color: "#00529F" },
  { id: "bni", name: "BNI", color: "#005E6A" },
  { id: "btn", name: "BTN", color: "#003A70" },
  { id: "cimb", name: "CIMB Niaga", color: "#ED1B2D" },
  { id: "bsi", name: "Bank Syariah Indonesia (BSI)", color: "#00A39D" },
  { id: "permata", name: "Permata Bank", color: "#78BE20" },
  { id: "danamon", name: "Bank Danamon", color: "#003366" },
  { id: "jago", name: "Bank Jago", color: "#FFD500" },
  { id: "seabank", name: "SeaBank", color: "#FE5D26" },
  { id: "blu", name: "blu by BCA Digital", color: "#00C2FF" },
  { id: "jenius", name: "Jenius (BTPN)", color: "#00A4E4" },
  { id: "other", name: "Bank Lainnya", color: "#475569" },
];

const EWALLET_PROVIDERS: ProviderItem[] = [
  { id: "gopay", name: "GoPay", color: "#00AED6" },
  { id: "ovo", name: "OVO", color: "#4C2A86" },
  { id: "dana", name: "DANA", color: "#118EEA" },
  { id: "shopeepay", name: "ShopeePay", color: "#EE4D2D" },
  { id: "linkaja", name: "LinkAja", color: "#ED1C24" },
  { id: "astrapay", name: "AstraPay", color: "#004B93" },
  { id: "isaku", name: "i.saku", color: "#0072CE" },
  { id: "other", name: "E-Wallet Lainnya", color: "#475569" },
];

const CREDIT_CARD_PROVIDERS: ProviderItem[] = [
  { id: "bca", name: "BCA Card", color: "#00529C" },
  { id: "mandiri", name: "Mandiri Card", color: "#003D79" },
  { id: "bni", name: "BNI Card", color: "#005E6A" },
  { id: "bri", name: "BRI Card", color: "#00529F" },
  { id: "cimb", name: "CIMB Niaga Card", color: "#ED1B2D" },
  { id: "jenius", name: "Jenius Card", color: "#00A4E4" },
  { id: "mega", name: "Bank Mega Card", color: "#F7941D" },
  { id: "danamon", name: "Danamon Card", color: "#003366" },
  { id: "permata", name: "Permata Card", color: "#78BE20" },
  { id: "other", name: "Kartu Kredit Lainnya", color: "#475569" },
];

const PAYLATER_PROVIDERS: ProviderItem[] = [
  { id: "spaylater", name: "SPayLater (Shopee)", color: "#EE4D2D" },
  { id: "gopaylater", name: "GoPay Later", color: "#00AED6" },
  { id: "kredivo", name: "Kredivo", color: "#FF5722" },
  { id: "akulaku", name: "Akulaku", color: "#E51C23" },
  { id: "traveloka_paylater", name: "Traveloka PayLater", color: "#0264D6" },
  { id: "indodana", name: "Indodana", color: "#00A859" },
  { id: "atome", name: "Atome", color: "#FFFF00" },
  { id: "other", name: "PayLater Lainnya", color: "#475569" },
];

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ChevronUpIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

interface DueCalculationResult {
  paymentDay: number;
  isNextMonth: boolean;
  daysDiff: number;
}

function computeFromOffset(cutoff: number, daysAfter: number): DueCalculationResult {
  const c = Math.max(1, Math.min(28, Math.round(cutoff) || 1));
  const d = Math.max(1, Math.round(daysAfter) || 1);
  const sum = c + d;
  if (sum <= 30) {
    return {
      paymentDay: Math.min(28, sum),
      isNextMonth: false,
      daysDiff: d,
    };
  }
  const nextDay = Math.min(28, Math.max(1, sum - 30));
  return {
    paymentDay: nextDay,
    isNextMonth: true,
    daysDiff: d,
  };
}

function computeFromDates(cutoff: number, payment: number): DueCalculationResult {
  const c = Math.max(1, Math.min(28, Math.round(cutoff) || 1));
  const p = Math.max(1, Math.min(28, Math.round(payment) || 1));
  if (p > c) {
    return {
      paymentDay: p,
      isNextMonth: false,
      daysDiff: p - c,
    };
  }
  return {
    paymentDay: p,
    isNextMonth: true,
    daysDiff: 30 - c + p,
  };
}

export function WalletFormModal({
  open,
  onClose,
  wallet,
  onSuccess,
  onOpenReconcile,
}: {
  open: boolean;
  onClose: () => void;
  wallet: WalletDto | null;
  onSuccess: (msg: string) => void;
  onOpenReconcile?: (wallet: WalletDto) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const formId = useId();

  // Core Form State
  const [uiType, setUiType] = useState<WalletUiType>("bank");
  const [provider, setProvider] = useState<WalletProvider>("bca");
  const [role, setRole] = useState<"spending" | "savings">("spending");
  const [name, setName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [balance, setBalance] = useState("0");
  const [creditLimit, setCreditLimit] = useState("0");
  const [pemakaian, setPemakaian] = useState("0");
  const [cutoffDay, setCutoffDay] = useState("21");
  const [statementDay, setStatementDay] = useState<number | null>(null);
  const [paymentDay, setPaymentDay] = useState("7");
  const [dueMode, setDueMode] = useState<"days" | "date">("days");
  const [daysAfterCutoff, setDaysAfterCutoff] = useState("16");
  const [color, setColor] = useState("#00529C");
  const [isActive, setIsActive] = useState(true);
  const [openingEditOpen, setOpeningEditOpen] = useState(false);

  // Dropdown UI State
  const [typeDropdownOpen, setTypeDropdownOpen] = useState(false);
  const [providerDropdownOpen, setProviderDropdownOpen] = useState(false);
  const [providerSearch, setProviderSearch] = useState("");

  // Error & Confirmation State
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cascadeRequired, setCascadeRequired] = useState(false);
  const [cascadeConfirmed, setCascadeConfirmed] = useState(false);

  const dueInfo = useMemo<DueCalculationResult>(() => {
    const c = Number(cutoffDay) || 21;
    if (dueMode === "days") {
      const d = Number(daysAfterCutoff) || 16;
      return computeFromOffset(c, d);
    } else {
      const p = Number(paymentDay) || 7;
      return computeFromDates(c, p);
    }
  }, [cutoffDay, dueMode, daysAfterCutoff, paymentDay]);

  const isEditing = Boolean(wallet);
  const typeRef = useRef<HTMLDivElement>(null);
  const providerRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (typeRef.current && !typeRef.current.contains(e.target as Node)) {
        setTypeDropdownOpen(false);
      }
      if (providerRef.current && !providerRef.current.contains(e.target as Node)) {
        setProviderDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Initialize form state
  useEffect(() => {
    if (!open) {
      setConfirmDelete(false);
      setCascadeRequired(false);
      setCascadeConfirmed(false);
      setTypeDropdownOpen(false);
      setProviderDropdownOpen(false);
      setProviderSearch("");
      return;
    }

    setError("");
    setConfirmDelete(false);
    setOpeningEditOpen(false);
    setCascadeRequired(false);
    setCascadeConfirmed(false);
    setTypeDropdownOpen(false);
    setProviderDropdownOpen(false);
    setProviderSearch("");

    if (wallet) {
      // Map existing wallet to uiType
      const isPaylaterProvider =
        wallet.provider !== "other" && PAYLATER_PROVIDERS.some((p) => p.id === wallet.provider);
      let initialUiType: WalletUiType = "bank";
      if (wallet.type === "credit_card") {
        initialUiType =
          isPaylaterProvider || wallet.name.toLowerCase().includes("paylater")
            ? "paylater"
            : "credit_card";
      } else if (wallet.type === "cash") {
        initialUiType = "cash";
      } else if (wallet.type === "ewallet") {
        initialUiType = "ewallet";
      } else {
        initialUiType = "bank";
      }

      setUiType(initialUiType);
      setProvider(wallet.provider || "other");
      setRole(wallet.role === "savings" ? "savings" : "spending");
      setName(wallet.name);
      setAccountNumber(wallet.accountNumber ?? "");
      setBalance(formatSignedDigitsInput(String(wallet.openingBalance)));
      setCreditLimit((wallet.creditLimit ?? 0).toLocaleString("id-ID"));
      setPemakaian((wallet.limitUsed ?? 0).toLocaleString("id-ID"));
      const c = wallet.cutoffDay ?? 21;
      const p = wallet.paymentDay ?? 7;
      setCutoffDay(String(c));
      setStatementDay(wallet.statementDay ?? null);
      setPaymentDay(String(p));
      const res = computeFromDates(c, p);
      setDaysAfterCutoff(String(res.daysDiff || 16));
      setDueMode("days");
      setColor(wallet.color || "#00529C");
      setIsActive(wallet.isActive);
    } else {
      // Fresh new wallet state
      setUiType("bank");
      setProvider("bca");
      setRole("spending");
      setName("BCA");
      setAccountNumber("");
      setBalance("0");
      setCreditLimit("0");
      setPemakaian("0");
      setCutoffDay("21");
      setStatementDay(null);
      setPaymentDay("7");
      setDaysAfterCutoff("16");
      setDueMode("days");
      setColor("#00529C");
      setIsActive(true);
    }
  }, [open, wallet]);

  // Provider List by Type
  const currentProviderList = (() => {
    switch (uiType) {
      case "bank":
        return BANK_PROVIDERS;
      case "ewallet":
        return EWALLET_PROVIDERS;
      case "credit_card":
        return CREDIT_CARD_PROVIDERS;
      case "paylater":
        return PAYLATER_PROVIDERS;
      default:
        return [];
    }
  })();

  const filteredProviders = currentProviderList.filter((p) =>
    p.name.toLowerCase().includes(providerSearch.toLowerCase()),
  );

  const selectedProviderMeta = currentProviderList.find((p) => p.id === provider);

  // Type change handler
  const handleSelectType = (selectedType: WalletUiType) => {
    setUiType(selectedType);
    setTypeDropdownOpen(false);
    setProviderSearch("");

    if (selectedType === "bank") {
      setProvider("bca");
      setColor("#00529C");
      if (!isEditing || !name.trim()) setName("BCA");
    } else if (selectedType === "ewallet") {
      setProvider("gopay");
      setColor("#00AED6");
      if (!isEditing || !name.trim()) setName("GoPay");
    } else if (selectedType === "credit_card") {
      setProvider("bca");
      setColor("#00529C");
      setCutoffDay("21");
      setDaysAfterCutoff("16");
      setPaymentDay("7");
      if (!isEditing || !name.trim()) setName("BCA Card");
    } else if (selectedType === "paylater") {
      setProvider("spaylater");
      setColor("#EE4D2D");
      setCutoffDay("25");
      setDaysAfterCutoff("10");
      setPaymentDay("5");
      if (!isEditing || !name.trim()) setName("SPayLater");
    } else if (selectedType === "cash") {
      setProvider("cash");
      setColor("#10B981");
      if (!isEditing || !name.trim()) setName("Tunai");
    }
  };

  // Provider change handler
  const handleSelectProvider = (item: ProviderItem) => {
    setProvider(item.id);
    setColor(item.color);
    setProviderDropdownOpen(false);
    setProviderSearch("");

    // Auto update suggested name if default or empty
    const previousLabel = selectedProviderMeta?.name ?? "";
    if (!name.trim() || name === previousLabel) {
      setName(item.name);
    }
  };

  // Mutation Save
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Nama dompet wajib diisi.");

      const isCreditType = uiType === "credit_card" || uiType === "paylater";
      const actualType: WalletType = isCreditType
        ? "credit_card"
        : uiType === "cash"
          ? "cash"
          : uiType === "ewallet"
            ? "ewallet"
            : "bank";

      const actualAccountGroup: AccountGroup = isCreditType
        ? "credit"
        : uiType === "cash"
          ? "cash"
          : uiType === "ewallet"
            ? "ewallet"
            : "bank";

      const actualRole: WalletRole = isCreditType ? "credit_card" : role;
      const parsedBalance = parseSignedInt(balance);
      const parsedLimit = isCreditType ? parsePositiveInt(creditLimit) : null;
      const parsedInitialUsage = isCreditType && !isEditing ? parsePositiveInt(pemakaian) : 0;
      const parsedCutoff = isCreditType ? Number(cutoffDay) || 1 : null;
      const parsedPayment = isCreditType ? dueInfo.paymentDay : null;

      if (!isCreditType && Math.abs(parsedBalance) > MAX_IDR_AMOUNT) {
        throw new Error("Nominal saldo maksimal Rp 2.147.483.647.");
      }
      if (isCreditType && parsedLimit !== null && parsedLimit > MAX_IDR_AMOUNT) {
        throw new Error("Limit kartu maksimal Rp 2.147.483.647.");
      }
      if (isCreditType && !isEditing && parsedInitialUsage > MAX_IDR_AMOUNT) {
        throw new Error("Pemakaian awal maksimal Rp 2.147.483.647.");
      }

      if (isEditing && wallet) {
        const syncedStatementDay = isCreditType
          ? parsedCutoff !== wallet.cutoffDay
            ? parsedCutoff
              ? Math.min(28, parsedCutoff + 1)
              : null
            : statementDay
          : null;
        return api.updateWallet(wallet.id, {
          name: name.trim(),
          role: actualRole,
          accountGroup: actualAccountGroup,
          provider,
          openingBalance: isCreditType ? 0 : parsedBalance,
          accountNumber: accountNumber.trim() || null,
          creditLimit: parsedLimit,
          cutoffDay: parsedCutoff,
          statementDay: syncedStatementDay,
          paymentDay: parsedPayment,
          color,
          isActive,
        });
      }

      return api.createWallet({
        name: name.trim(),
        type: actualType,
        accountGroup: actualAccountGroup,
        provider,
        role: actualRole,
        openingBalance: isCreditType ? 0 : parsedBalance,
        initialUsage: isCreditType ? parsedInitialUsage : undefined,
        accountNumber: accountNumber.trim() || null,
        creditLimit: parsedLimit,
        cutoffDay: parsedCutoff,
        statementDay: isCreditType && parsedCutoff ? Math.min(28, parsedCutoff + 1) : null,
        paymentDay: parsedPayment,
        color,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: ["goals"] });
      await queryClient.invalidateQueries({ queryKey: ["recurring-rules"] });
      onSuccess(
        isEditing ? `Dompet ${name} berhasil diperbarui` : `Dompet ${name} berhasil ditambahkan`,
      );
      onClose();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : "Gagal menyimpan dompet.",
      );
    },
  });

  // Mutation Delete
  const deleteMutation = useMutation({
    mutationFn: async (cascade: boolean) => {
      if (!wallet) return;
      return api.deleteWallet(wallet.id, cascade);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["assets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      await queryClient.invalidateQueries({ queryKey: ["goals"] });
      await queryClient.invalidateQueries({ queryKey: ["recurring-rules"] });
      onSuccess(`Dompet ${wallet?.name} berhasil dihapus.`);
      onClose();
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError && (err.data as { requiresCascade?: boolean })?.requiresCascade) {
        setCascadeRequired(true);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Gagal menghapus dompet.");
      }
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    saveMutation.mutate();
  };

  const isCreditOrPaylater = uiType === "credit_card" || uiType === "paylater";
  const labelClass =
    "block text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]";

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={isEditing ? `Edit Dompet: ${wallet?.name}` : "Tambah Dompet"}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isEditing && !confirmDelete ? (
            <Button
              variant="secondary"
              onClick={() => {
                setError("");
                setConfirmDelete(true);
              }}
              className="text-xs text-[var(--destructive)]"
            >
              <TrashIcon className="w-4 h-4" />
              <span>Hapus</span>
            </Button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2 ml-auto">
            <Button variant="secondary" onClick={onClose}>
              Batal
            </Button>
            <Button
              type="submit"
              form={formId}
              disabled={saveMutation.isPending || deleteMutation.isPending}
            >
              {saveMutation.isPending
                ? "Menyimpan..."
                : isEditing
                  ? "Simpan Perubahan"
                  : "Tambah Dompet"}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[12px] border border-[var(--destructive)] bg-[var(--destructive)]/10 p-3 text-xs text-[var(--destructive)]"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. TIPE SELECTOR */}
        <div className="relative space-y-1.5" ref={typeRef}>
          <span className={labelClass}>TIPE</span>
          <button
            type="button"
            disabled={isEditing}
            onClick={() => {
              setTypeDropdownOpen((prev) => !prev);
              setProviderDropdownOpen(false);
            }}
            className={`min-h-[44px] w-full rounded-[14px] bg-[var(--card)] border px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] flex items-center justify-between transition-all disabled:opacity-60 ${
              typeDropdownOpen
                ? "border-[var(--primary)] ring-2 ring-[var(--primary)]/20"
                : "border-[var(--control-border)]"
            }`}
          >
            <span>{WALLET_UI_TYPES.find((t) => t.id === uiType)?.label}</span>
            {typeDropdownOpen ? (
              <ChevronUpIcon className="text-[var(--muted-foreground)]" />
            ) : (
              <ChevronDownIcon className="text-[var(--muted-foreground)]" />
            )}
          </button>
          {isEditing && (
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Tipe dompet tidak dapat diubah setelah dibuat.
            </p>
          )}

          {!isEditing && typeDropdownOpen && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-[18px] border border-[var(--control-border)] bg-[var(--card)] shadow-2xl p-1.5 space-y-1">
              {WALLET_UI_TYPES.map((t) => {
                const isSelected = uiType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectType(t.id)}
                    className={`w-full px-4 py-2.5 rounded-[12px] text-sm flex items-center justify-between transition-colors ${
                      isSelected
                        ? "bg-[var(--primary-solid)] text-[var(--primary-solid-foreground)] font-bold shadow-sm"
                        : "text-[var(--foreground)] font-medium hover:bg-[var(--surface)]"
                    }`}
                  >
                    <span>{t.label}</span>
                    {isSelected && (
                      <CheckIcon className="w-4 h-4 text-[var(--primary-solid-foreground)]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 2. PENYEDIA DROPDOWN (Hidden for Cash/Tunai) */}
        {uiType !== "cash" && (
          <div className="relative space-y-1.5" ref={providerRef}>
            <span className={labelClass}>
              {uiType === "ewallet" ? "PENYEDIA DOMPET" : "PENYEDIA"}
            </span>
            <button
              type="button"
              onClick={() => {
                setProviderDropdownOpen((prev) => !prev);
                setTypeDropdownOpen(false);
              }}
              className={`min-h-[44px] w-full rounded-[14px] bg-[var(--card)] border px-4 py-2.5 text-sm font-semibold flex items-center justify-between transition-all ${
                providerDropdownOpen
                  ? "border-[var(--primary)] ring-2 ring-[var(--primary)]/20"
                  : "border-[var(--control-border)]"
              }`}
            >
              <span
                className={
                  selectedProviderMeta
                    ? "text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }
              >
                {selectedProviderMeta?.name ?? "Pilih penyedia..."}
              </span>
              {providerDropdownOpen ? (
                <ChevronUpIcon className="text-[var(--muted-foreground)]" />
              ) : (
                <ChevronDownIcon className="text-[var(--muted-foreground)]" />
              )}
            </button>

            {providerDropdownOpen && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-[18px] border border-[var(--control-border)] bg-[var(--card)] shadow-2xl p-2 space-y-2">
                <div className="px-1">
                  <TextInput
                    type="search"
                    label="Cari penyedia"
                    isLabelHidden
                    value={providerSearch}
                    onChange={setProviderSearch}
                    placeholder="Cari penyedia..."
                    size="sm"
                    width="100%"
                  />
                </div>

                <div className="max-h-[190px] overflow-y-auto space-y-0.5 pr-1">
                  {filteredProviders.length === 0 ? (
                    <div className="p-3 text-center text-xs text-[var(--muted-foreground)]">
                      Penyedia tidak ditemukan
                    </div>
                  ) : (
                    filteredProviders.map((p) => {
                      const isSelected = provider === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectProvider(p)}
                          className={`w-full px-3.5 py-2 rounded-[10px] text-sm text-left flex items-center justify-between transition-colors ${
                            isSelected
                              ? "bg-[var(--soft)] text-[var(--soft-foreground)] font-bold"
                              : "text-[var(--foreground)] font-medium hover:bg-[var(--surface)]"
                          }`}
                        >
                          <span>{p.name}</span>
                          {isSelected && <CheckIcon className="w-4 h-4" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. NAMA DOMPET */}
        <TextInput
          label="NAMA"
          value={name}
          onChange={setName}
          isRequired
          width="100%"
          placeholder={
            uiType === "bank"
              ? "Contoh: BCA"
              : uiType === "ewallet"
                ? "Contoh: GoPay"
                : isCreditOrPaylater
                  ? "Contoh: BCA Card"
                  : "Contoh: Tunai"
          }
        />

        {/* 4. NOMOR REKENING (OPSIONAL) - For Bank & E-Wallet */}
        {(uiType === "bank" || uiType === "ewallet") && (
          <TextInput
            label="NOMOR REKENING (OPSIONAL)"
            value={accountNumber}
            onChange={setAccountNumber}
            placeholder={uiType === "ewallet" ? "No. HP / Rekening" : "No. Rekening"}
            width="100%"
          />
        )}

        {/* 5. PERAN DOMPET & SALDO - For Bank, E-Wallet, Tunai */}
        {!isCreditOrPaylater && (
          <>
            <Selector
              label="PERAN DOMPET"
              value={role}
              onChange={(val) => {
                if (val) setRole(val as "spending" | "savings");
              }}
              width="100%"
              options={[
                { value: "spending", label: "Kas Harian" },
                { value: "savings", label: "Tabungan (tidak dihitung siap pakai)" },
              ]}
            />

            {isEditing && wallet && (
              <div className="rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className={labelClass}>SALDO SAAT INI</span>
                  <strong className="tabular-nums font-mono text-base font-black text-[var(--foreground)]">
                    {formatRupiah(wallet.balance, isMasked)}
                  </strong>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {!onOpenReconcile && (
                    <p className="text-[11px] text-[var(--muted-foreground)]">
                      Gunakan Cocokkan Saldo di halaman Dompet untuk menyesuaikan saldo saat ini.
                    </p>
                  )}
                  {onOpenReconcile && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenReconcile(wallet);
                      }}
                      className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--control-border)] bg-[var(--card)] px-3 text-xs font-semibold text-[var(--primary)] hover:border-[var(--primary)] transition-colors"
                    >
                      Cocokkan Saldo
                    </button>
                  )}
                </div>
              </div>
            )}

            {isEditing && wallet && !openingEditOpen ? (
              <button
                type="button"
                onClick={() => setOpeningEditOpen(true)}
                className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--muted-foreground)] underline-offset-4 hover:text-[var(--foreground)] hover:underline"
              >
                Ubah saldo awal
              </button>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="wallet-balance-input" className={labelClass}>
                    {isEditing ? "SALDO AWAL" : "SALDO SAAT INI"}
                  </label>
                  {isEditing && wallet && (
                    <button
                      type="button"
                      onClick={() => {
                        setBalance(formatSignedDigitsInput(String(wallet.openingBalance)));
                        setOpeningEditOpen(false);
                      }}
                      className="inline-flex min-h-[44px] items-center px-1 text-xs font-semibold text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      Batal ubah
                    </button>
                  )}
                </div>
                <RupiahInput
                  label={isEditing ? "SALDO AWAL" : "SALDO SAAT INI"}
                  isLabelHidden
                  value={balance}
                  onChange={setBalance}
                  allowNegative={isEditing}
                  placeholder="0"
                />
                {isEditing && wallet && (
                  <p className="text-[11px] text-[var(--destructive)]">
                    Saldo sekarang ikut berubah jadi{" "}
                    <strong className="tabular-nums font-bold">
                      {formatRupiah(
                        wallet.balance + parseSignedInt(balance) - wallet.openingBalance,
                        isMasked,
                      )}
                    </strong>
                    . Untuk menyamakan dengan m-banking, pakai Cocokkan Saldo.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {/* 6. CREDIT LIMIT & PEMAKAIAN - For Kartu Kredit & PayLater */}
        {isCreditOrPaylater && (
          <>
            <RupiahInput
              label={uiType === "paylater" ? "LIMIT PAYLATER" : "LIMIT"}
              value={creditLimit}
              onChange={setCreditLimit}
              placeholder="0"
            />

            {isEditing ? (
              <div className="flex items-baseline justify-between gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
                <span className="text-xs text-[var(--muted-foreground)]">
                  Pemakaian saat ini (otomatis)
                </span>
                <strong className="tabular-nums text-sm font-bold text-[var(--foreground)]">
                  {formatRupiah(parsePositiveInt(pemakaian), isMasked)}
                </strong>
              </div>
            ) : (
              <RupiahInput
                label="PEMAKAIAN"
                labelTooltip="Tagihan atau pemakaian kartu kredit/paylater saat ini"
                value={pemakaian}
                onChange={setPemakaian}
                placeholder="0"
              />
            )}

            {/* SIKLUS TAGIHAN & JATUH TEMPO */}
            <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={labelClass}>Siklus Tagihan &amp; Jatuh Tempo</span>
                <SegmentedControl
                  label="Mode hitung jatuh tempo"
                  size="sm"
                  value={dueMode}
                  onChange={(val) => {
                    if (val === "days") {
                      setDueMode("days");
                      setDaysAfterCutoff(String(dueInfo.daysDiff));
                    } else {
                      setDueMode("date");
                      setPaymentDay(String(dueInfo.paymentDay));
                    }
                  }}
                >
                  <SegmentedControlItem value="days" label="Hitung Hari" />
                  <SegmentedControlItem value="date" label="Tanggal Tetap" />
                </SegmentedControl>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <NumberInput
                  label="Tgl Tutup Buku"
                  value={Number(cutoffDay) || 1}
                  onChange={(val) => setCutoffDay(String(Math.max(1, Math.min(28, Math.round(val || 1)))))}
                  min={1}
                  max={28}
                  isIntegerOnly
                  hasNumberSteppers
                  width="100%"
                />

                {dueMode === "days" ? (
                  <NumberInput
                    label="Jatuh Tempo (+Hari)"
                    value={Number(daysAfterCutoff) || 1}
                    onChange={(val) =>
                      setDaysAfterCutoff(String(Math.max(1, Math.min(60, Math.round(val || 1)))))
                    }
                    min={1}
                    max={60}
                    isIntegerOnly
                    hasNumberSteppers
                    width="100%"
                  />
                ) : (
                  <NumberInput
                    label="Tgl Jatuh Tempo"
                    value={Number(paymentDay) || 1}
                    onChange={(val) =>
                      setPaymentDay(String(Math.max(1, Math.min(28, Math.round(val || 1)))))
                    }
                    min={1}
                    max={28}
                    isIntegerOnly
                    hasNumberSteppers
                    width="100%"
                  />
                )}
              </div>

              <p className="text-xs text-[var(--muted-foreground)]">
                {dueMode === "days" ? (
                  <>
                    Jatuh tempo{" "}
                    <strong className="text-[var(--foreground)]">
                      tgl {dueInfo.paymentDay}{" "}
                      {dueInfo.isNextMonth ? "bulan depan" : "bulan yang sama"}
                    </strong>
                  </>
                ) : (
                  <>
                    Jatuh tempo{" "}
                    <strong className="text-[var(--foreground)]">
                      {dueInfo.daysDiff} hari setelah tutup buku
                    </strong>
                  </>
                )}
              </p>
            </div>
          </>
        )}

        {/* 7. ACTIVE TOGGLE IF EDITING */}
        {isEditing && (
          <CheckboxInput
            label="Dompet Aktif (Tampilkan di pilihan transaksi)"
            value={isActive}
            onChange={setIsActive}
          />
        )}

        {/* 8. DELETE CONFIRMATION BOX IF EDITING */}
        {isEditing && confirmDelete && (
          <div className="rounded-[14px] border border-[var(--destructive)] bg-[var(--destructive)]/5 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-[var(--destructive)]">
              <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[var(--foreground)]">
                  Hapus Dompet {wallet?.name}?
                </h4>
                <p className="text-xs text-[var(--muted-foreground)]">
                  {cascadeRequired
                    ? "Dompet ini memiliki riwayat transaksi atau kewajiban aktif. Menghapusnya akan menghapus seluruh data transaksi terkait secara permanen."
                    : "Apakah Anda yakin ingin menghapus dompet ini? Tindakan ini tidak dapat dibatalkan."}
                </p>
              </div>
            </div>

            {cascadeRequired && (
              <div className="rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2.5">
                <CheckboxInput
                  label="Saya mengerti & setuju menghapus dompet ini beserta seluruh transaksinya"
                  value={cascadeConfirmed}
                  onChange={setCascadeConfirmed}
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmDelete(false);
                  setCascadeRequired(false);
                  setCascadeConfirmed(false);
                  setError("");
                }}
              >
                Batal
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={deleteMutation.isPending || (cascadeRequired && !cascadeConfirmed)}
                onClick={() => deleteMutation.mutate(cascadeConfirmed || cascadeRequired)}
              >
                {deleteMutation.isPending ? "Menghapus..." : "Ya, Hapus Permanen"}
              </Button>
            </div>
          </div>
        )}
      </form>
    </ModalSheet>
  );
}
