import { type CSSProperties, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { ccCycleForDate, ccDueDateForCycle, shiftMonth } from "../../../shared/src/dates";
import { RupiahInput, toIsoDate } from "../components/AstryxInputs";
import type { DebtDirection, DebtKind } from "../../../shared/src/types";
import { BankBadge } from "../components/BankBadge";
import { daysUntil, dueCountdownLabel, isDueUrgent } from "../components/CycleBurdenCard";
import { EditDebtModal } from "../components/EditDebtModal";
import { HelpTooltip } from "../components/HelpTooltip";
import {
  CardDebtIcon,
  CheckIcon,
  ClockIcon,
  EditIcon,
  LightbulbIcon,
  PlusIcon,
  SplitPayIcon,
  TrashIcon,
} from "../components/Icons";
import type { SplitPayTarget } from "../components/SplitPayModal";
import { Badge, Button, Card, ModalSheet, ProgressBar, StateView } from "../components/UI";
import { api, ApiError, type DebtAccountDto, type DebtsDto, type InstallmentDto } from "../lib/api";
import {
  formatCompactRupiah,
  formatMonthTitle,
  formatPeriodRangeLabel,
  formatRupiah,
  formatShortDate,
  jakartaToday,
  MAX_IDR_AMOUNT,
  parsePositiveInt,
} from "../lib/format";
import { budgetKeys } from "../lib/queryKeys";
import { usePrivacyMode } from "../lib/usePrivacyMode";

type DebtPageTab = "summary" | "loan" | "cards" | "payroll" | "receivable";

/** Open/closed state remembered on this device; closed until the user opens it. */
function usePersistedOpen(storageKey: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) === "true");
  const toggle = () =>
    setOpen((prev) => {
      localStorage.setItem(storageKey, String(!prev));
      return !prev;
    });
  return [open, toggle];
}

const KIND_BADGE_LABEL: Record<DebtKind, string> = {
  loan: "Pinjaman Tunai",
  card_installment: "Cicilan CC",
  payroll: "Potong Gaji",
  receivable: "Piutang",
};

/**
 * Picks the smartest default statement cycle for a credit card:
 * 1. Earliest printed & unpaid statement (`closingDate <= today && !settled && remainingBill > 0`)
 * 2. Otherwise the currently running statement (`ccCycleForDate(today, card.cutoffDay)`)
 */
function pickDefaultCardCycle(
  card: DebtsDto["cards"][number] | null,
  today: string,
  fallbackCycle: string,
): string {
  if (!card) return fallbackCycle;
  const urgentPrinted = [...card.cycleSummaries]
    .filter((c) => c.closingDate <= today && !c.settled && c.remainingBill > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  if (urgentPrinted) return urgentPrinted.cycleKey;

  const runningKey = ccCycleForDate(today, card.cutoffDay);
  return (
    card.cycleSummaries.find((c) => c.cycleKey === runningKey)?.cycleKey ??
    card.cycleSummaries[0]?.cycleKey ??
    fallbackCycle
  );
}

type CycleChecklistItem =
  | {
      type: "cc_bill";
      key: string;
      title: string;
      dueDate: string;
      totalAmount: number;
      remainingAmount: number;
      isPaid: boolean;
      walletId: number;
      cycleKey: string;
      unpaidInstallmentIds: number[];
    }
  | {
      type: "installment";
      key: string;
      title: string;
      lender: string;
      dueDate: string;
      totalAmount: number;
      remainingAmount: number;
      isPaid: boolean;
      installmentId: number;
    };

function accountMonthlyAmount(
  acc: DebtAccountDto,
  nextInstallmentByAccount: Map<number, InstallmentDto>,
): number {
  const next = nextInstallmentByAccount.get(acc.id);
  if (next) return next.plannedAmount;
  const left = acc.totalInstallments - acc.paidInstallments;
  if (left > 0 && acc.remainingBalance > 0) {
    return Math.round(acc.remainingBalance / left);
  }
  return 0;
}

export function DebtsPage({
  data,
  onOpenAddDebt,
  onPayInstallment,
  onPayCcCycle,
  onOpenSplitPay,
  onToast,
}: {
  data: DebtsDto;
  onOpenAddDebt: (opts?: { direction?: DebtDirection; kind?: DebtKind }) => void;
  onPayInstallment: (installmentId: number) => void;
  onPayCcCycle: (cycleKey: string, installmentIds: number[], ccWalletId?: number) => void;
  onOpenSplitPay: (target: SplitPayTarget) => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isMasked } = usePrivacyMode();
  const today = jakartaToday();

  const [selectedTab, setActiveTab] = useState<DebtPageTab>("summary");
  const [showClosed, setShowClosed] = useState(false);
  const [showCardInstallments, toggleCardInstallments] = usePersistedOpen(
    "ft-debts-cc-installments-open",
  );
  const [showCardTransactions, toggleCardTransactions] = usePersistedOpen(
    "ft-debts-cc-transactions-open",
  );

  // Multi-CC selection
  const cards = data.cards ?? [];
  const [selectedCardId, setSelectedCardId] = useState<number>(() => cards[0]?.walletId ?? 0);

  const activeCard = useMemo(
    () => cards.find((c) => c.walletId === selectedCardId) ?? cards[0] ?? null,
    [cards, selectedCardId],
  );

  const activeCardWallet = useMemo(
    () => data.wallets.find((w) => w.id === activeCard?.walletId) ?? null,
    [data.wallets, activeCard],
  );

  const [selectedCycle, setSelectedCycle] = useState<string>(() =>
    pickDefaultCardCycle(cards[0] ?? null, jakartaToday(), data.currentCcCycle),
  );

  // Early Payoff Modal State
  const [payoffTarget, setPayoffTarget] = useState<{
    id: number;
    name: string;
    lender: string;
    direction: DebtDirection;
    remaining: number;
    interestRateBps?: number | null;
  } | null>(null);

  const [payoffWalletId, setPayoffWalletId] = useState<number>(() => {
    const liquid = data.wallets.filter((w) => w.isActive && w.type !== "credit_card");
    return liquid[0]?.id ?? 0;
  });
  const [payoffDate, setPayoffDate] = useState<string>(jakartaToday);
  const [payoffAmountInput, setPayoffAmountInput] = useState<string>("");
  const [payoffError, setPayoffError] = useState<string>("");

  const liquidWallets = useMemo(
    () => data.wallets.filter((w) => w.isActive && w.type !== "credit_card"),
    [data.wallets],
  );

  const selectedPayoffWallet = useMemo(
    () => liquidWallets.find((w) => w.id === payoffWalletId) ?? liquidWallets[0] ?? null,
    [liquidWallets, payoffWalletId],
  );

  const [deletingAccount, setDeletingAccount] = useState<DebtAccountDto | null>(null);
  const [editingAccount, setEditingAccount] = useState<DebtAccountDto | null>(null);

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteDebt(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      onToast("Akun utang/piutang berhasil dihapus");
      setDeletingAccount(null);
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal menghapus akun.");
    },
  });

  const closeMutation = useMutation({
    mutationFn: ({ id, closed }: { id: number; closed: boolean }) => api.closeDebt(id, closed),
    onSuccess: async (_, vars) => {
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      onToast(vars.closed ? "Akun utang/piutang ditutup" : "Akun dibuka kembali");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal mengubah status akun.");
    },
  });

  const unsettleMutation = useMutation({
    mutationFn: (id: number) => api.unsettleInstallment(id, true),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      onToast("Status lunas cicilan dibatalkan");
    },
    onError: (err) => {
      onToast(err instanceof ApiError ? err.message : "Gagal membatalkan status lunas.");
    },
  });

  const payoffMutation = useMutation({
    mutationFn: async () => {
      if (!payoffTarget) return;
      const customAmt = parsePositiveInt(payoffAmountInput);
      const effectiveAmt = customAmt > 0 ? customAmt : payoffTarget.remaining;
      if (effectiveAmt > MAX_IDR_AMOUNT) {
        throw new Error(`Nominal pelunasan maksimal ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      }
      if (
        payoffTarget.direction !== "receivable" &&
        selectedPayoffWallet &&
        selectedPayoffWallet.balance < effectiveAmt
      ) {
        throw new Error(
          `Saldo dompet ${selectedPayoffWallet.name} tidak mencukupi untuk pelunasan.`,
        );
      }
      return api.earlyPayoff(payoffTarget.id, {
        fromWalletId: payoffWalletId,
        paymentDate: payoffDate,
        customAmount: customAmt > 0 ? customAmt : undefined,
        preventOverdraft: true,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["debts"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      await queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.summaryRoot });
      await queryClient.invalidateQueries({ queryKey: budgetKeys.all });
      onToast("Pelunasan berhasil dicatat dan akun ditutup.");
      setPayoffTarget(null);
    },
    onError: (err) => {
      setPayoffError(err instanceof ApiError ? err.message : "Gagal melakukan pelunasan.");
    },
  });

  const openPayoffModal = (account: {
    id: number;
    name: string;
    lender: string;
    direction: DebtDirection;
    remainingBalance: number;
    interestRateBps?: number | null;
  }) => {
    setPayoffTarget({
      id: account.id,
      name: account.name,
      lender: account.lender,
      direction: account.direction,
      remaining: account.remainingBalance,
      interestRateBps: account.interestRateBps,
    });
    setPayoffWalletId(liquidWallets[0]?.id ?? 0);
    setPayoffDate(jakartaToday());
    setPayoffAmountInput(String(account.remainingBalance));
    setPayoffError("");
  };

  // Bill picker: last, current and next cycle, plus any older cycle still unpaid.
  const cardCurrentCycle = activeCard
    ? ccCycleForDate(today, activeCard.cutoffDay)
    : data.currentCcCycle;
  const visibleCycles = (activeCard?.cycleSummaries ?? data.cycleSummaries)
    .filter(
      (c) =>
        (c.cycleKey >= shiftMonth(cardCurrentCycle, -1) &&
          c.cycleKey <= shiftMonth(cardCurrentCycle, 1)) ||
        (c.cycleKey < cardCurrentCycle && c.remainingBill > 0),
    )
    .sort((a, b) => a.cycleKey.localeCompare(b.cycleKey));

  const defaultActiveCardCycleKey = pickDefaultCardCycle(activeCard, today, cardCurrentCycle);
  const activeCycle =
    visibleCycles.find((c) => c.cycleKey === selectedCycle) ??
    visibleCycles.find((c) => c.cycleKey === defaultActiveCardCycleKey) ??
    visibleCycles[0] ??
    null;

  const cycleTransactions = useMemo(() => {
    if (!activeCard) return [];
    return data.ccTransactions.filter(
      (t) => t.walletId === activeCard.walletId && t.ccCycleKey === activeCycle?.cycleKey,
    );
  }, [data.ccTransactions, activeCard, activeCycle]);
  const cycleTransactionsTotal = cycleTransactions.reduce((sum, t) => sum + t.amount, 0);

  // Group accounts cleanly by debt type
  const activeLoanAccounts = useMemo(
    () =>
      data.accounts.filter((a) => !a.closed && a.direction !== "receivable" && a.kind === "loan"),
    [data.accounts],
  );
  const activePayrollAccounts = useMemo(
    () =>
      data.accounts.filter(
        (a) => !a.closed && a.direction !== "receivable" && a.kind === "payroll",
      ),
    [data.accounts],
  );
  const activeCardInstallments = useMemo(
    () =>
      data.accounts.filter(
        (a) => !a.closed && a.direction !== "receivable" && a.kind === "card_installment",
      ),
    [data.accounts],
  );
  const activeCardSpecificInstallments = useMemo(() => {
    if (!activeCard) return activeCardInstallments;
    return activeCardInstallments.filter(
      (a) => a.walletId === activeCard.walletId || (cards.length === 1 && !a.walletId),
    );
  }, [activeCardInstallments, activeCard, cards.length]);
  const cardInstallmentsRemaining = activeCardSpecificInstallments.reduce(
    (sum, a) => sum + a.remainingBalance,
    0,
  );
  const activeReceivableAccounts = useMemo(
    () => data.accounts.filter((a) => !a.closed && a.direction === "receivable"),
    [data.accounts],
  );

  // Map each account to its next upcoming installment (for monthly installment amount & next due date)
  const nextInstallmentByAccount = useMemo(() => {
    const map = new Map<number, InstallmentDto>();
    const sortedUpcoming = [...data.installments]
      .filter((i) => !i.accountClosed && i.status === "upcoming")
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    for (const inst of sortedUpcoming) {
      if (!map.has(inst.accountId)) {
        map.set(inst.accountId, inst);
      }
    }
    return map;
  }, [data.installments]);

  // Monthly Fixed Installment Commitments ("Anti-Kalkulator")
  const monthlyLoanInstallment = useMemo(
    () =>
      activeLoanAccounts.reduce(
        (sum, a) => sum + accountMonthlyAmount(a, nextInstallmentByAccount),
        0,
      ),
    [activeLoanAccounts, nextInstallmentByAccount],
  );
  const monthlyCcInstallment = useMemo(
    () =>
      activeCardInstallments.reduce(
        (sum, a) => sum + accountMonthlyAmount(a, nextInstallmentByAccount),
        0,
      ),
    [activeCardInstallments, nextInstallmentByAccount],
  );
  const monthlyPayrollInstallment = useMemo(
    () =>
      activePayrollAccounts.reduce(
        (sum, a) => sum + accountMonthlyAmount(a, nextInstallmentByAccount),
        0,
      ),
    [activePayrollAccounts, nextInstallmentByAccount],
  );
  const monthlyManualInstallmentTotal = monthlyLoanInstallment + monthlyCcInstallment;

  // Complete Current Gajian Cycle Checklist (Both Unpaid & Paid Manual Bills + Separate Payroll Info)
  const {
    checklistItems,
    unpaidManualCycleTotal,
    paidManualCycleTotal,
    totalManualCycleCommitment,
    unpaidManualCount,
    cyclePayrollTotal,
  } = useMemo(() => {
    const cardIds = new Set(cards.map((c) => c.walletId));
    const linkedCardInstAccountIds = new Set(
      data.accounts
        .filter(
          (a) =>
            a.kind === "card_installment" &&
            ((a.walletId !== null && cardIds.has(a.walletId)) ||
              (a.walletId === null && cards.length === 1)),
        )
        .map((a) => a.id),
    );

    const items: CycleChecklistItem[] = [];
    let payrollInCycle = 0;

    // 1. Loan (and any unlinked CC) installments due in or overdue before current gajian cycle
    for (const inst of data.installments) {
      if (inst.accountClosed || inst.direction === "receivable") continue;
      if (linkedCardInstAccountIds.has(inst.accountId)) continue;

      if (inst.accountKind === "payroll") {
        if (inst.dueDate >= data.gajianCycle.start && inst.dueDate <= data.gajianCycle.end) {
          payrollInCycle += inst.actualAmount ?? inst.plannedAmount;
        }
        continue;
      }

      const isUpcomingDueByCycleEnd =
        inst.status === "upcoming" && inst.dueDate <= data.gajianCycle.end;
      const isPaidInCurrentCycle =
        inst.status === "paid" &&
        inst.dueDate >= data.gajianCycle.start &&
        inst.dueDate <= data.gajianCycle.end;

      if (isUpcomingDueByCycleEnd || isPaidInCurrentCycle) {
        const amt = inst.actualAmount ?? inst.plannedAmount;
        items.push({
          type: "installment",
          key: `inst-${inst.id}`,
          title: inst.accountName,
          lender: inst.lender,
          dueDate: inst.dueDate,
          totalAmount: amt,
          remainingAmount: inst.status === "paid" ? 0 : inst.plannedAmount,
          isPaid: inst.status === "paid",
          installmentId: inst.id,
        });
      }
    }

    // 2. Printed Credit Card Statements due in (or overdue before) current gajian cycle
    for (const card of cards) {
      for (const cycle of card.cycleSummaries) {
        if (cycle.closingDate > today) continue;
        const isUnpaidDueByCycleEnd =
          !cycle.settled && cycle.remainingBill > 0 && cycle.dueDate <= data.gajianCycle.end;
        const isPaidInCurrentCycle =
          (cycle.settled || cycle.remainingBill === 0) &&
          cycle.totalBill > 0 &&
          cycle.dueDate >= data.gajianCycle.start &&
          cycle.dueDate <= data.gajianCycle.end;

        if (isUnpaidDueByCycleEnd || isPaidInCurrentCycle) {
          items.push({
            type: "cc_bill",
            key: `cc-${card.walletId}-${cycle.cycleKey}`,
            title: `Tagihan ${card.walletName} (${formatMonthTitle(cycle.cycleKey)})`,
            dueDate: cycle.dueDate,
            totalAmount: Math.max(cycle.totalBill, cycle.remainingBill),
            remainingAmount: cycle.settled ? 0 : cycle.remainingBill,
            isPaid: cycle.settled || cycle.remainingBill === 0,
            walletId: card.walletId,
            cycleKey: cycle.cycleKey,
            unpaidInstallmentIds: cycle.unpaidInstallmentIds,
          });
        }
      }
    }

    // Sort unpaid first by due date, then paid by due date
    items.sort((a, b) => {
      if (a.isPaid !== b.isPaid) return a.isPaid ? 1 : -1;
      return a.dueDate.localeCompare(b.dueDate);
    });

    const unpaidSum = items.reduce((sum, item) => sum + item.remainingAmount, 0);
    const totalSum = items.reduce((sum, item) => sum + item.totalAmount, 0);
    const paidSum = Math.max(0, totalSum - unpaidSum);
    const unpaidCnt = items.filter((i) => !i.isPaid).length;

    return {
      checklistItems: items,
      unpaidManualCycleTotal: unpaidSum,
      paidManualCycleTotal: paidSum,
      totalManualCycleCommitment: totalSum,
      unpaidManualCount: unpaidCnt,
      cyclePayrollTotal: payrollInCycle,
    };
  }, [cards, data.accounts, data.installments, data.gajianCycle, today]);

  // Unpaid printed CC bills total across all cards (for Ringkasan per Kategori CC card)
  const unpaidPrintedCcTotal = useMemo(
    () =>
      cards
        .flatMap((c) => c.cycleSummaries)
        .filter((s) => s.closingDate <= today && !s.settled && s.remainingBill > 0)
        .reduce((sum, s) => sum + s.remainingBill, 0),
    [cards, today],
  );

  // Only categories that hold something get a tab and a summary card.
  const categoryCounts: Record<Exclude<DebtPageTab, "summary">, number> = {
    loan: activeLoanAccounts.length,
    cards: cards.length,
    payroll: activePayrollAccounts.length,
    receivable: activeReceivableAccounts.length,
  };
  const activeTab: DebtPageTab =
    selectedTab === "summary" || categoryCounts[selectedTab] > 0 ? selectedTab : "summary";

  const closedAccounts = useMemo(() => {
    return data.accounts.filter((a) => {
      if (!a.closed) return false;
      if (activeTab === "loan") return a.direction !== "receivable" && a.kind === "loan";
      if (activeTab === "cards")
        return a.direction !== "receivable" && a.kind === "card_installment";
      if (activeTab === "payroll") return a.direction !== "receivable" && a.kind === "payroll";
      if (activeTab === "receivable") return a.direction === "receivable";
      return true;
    });
  }, [data.accounts, activeTab]);

  // Totals (prevent double-counting card_installment between remainingDebt and ccLimitUsed)
  const loanRemaining =
    data.totals.loanRemaining ?? activeLoanAccounts.reduce((sum, a) => sum + a.remainingBalance, 0);
  const payrollRemaining =
    data.totals.payrollRemaining ??
    activePayrollAccounts.reduce((sum, a) => sum + a.remainingBalance, 0);
  const cardInstallmentRemaining =
    data.totals.cardInstallmentRemaining ??
    activeCardInstallments.reduce((sum, a) => sum + a.remainingBalance, 0);
  const nonCcRemainingDebt = loanRemaining + payrollRemaining;
  const unlinkedCardInstallment = cards.length === 0 ? cardInstallmentRemaining : 0;
  const totalKewajiban =
    nonCcRemainingDebt + (data.totals.ccLimitUsed ?? 0) + unlinkedCardInstallment;

  const activeCardLimit = activeCard?.creditLimit ?? data.totals.ccLimit;
  const activeCardUsed = activeCard?.limitUsed ?? data.totals.ccLimitUsed;
  const activeCardAvailable = activeCard?.balance ?? data.totals.ccLimitAvailable;
  const ccPercent = activeCardLimit ? Math.round((activeCardUsed / activeCardLimit) * 100) : 0;

  // Card installments are billed on a statement; show that instead of the posting date.
  const cardBillLabel = (item: DebtsDto["installments"][number]): string | null => {
    if (item.accountKind !== "card_installment") return null;
    const acc = data.accounts.find((a) => a.id === item.accountId);
    const card =
      cards.find((c) => c.walletId === acc?.walletId) ?? (cards.length === 1 ? cards[0] : null);
    if (!card) return null;
    const due = ccDueDateForCycle(item.period, card.cutoffDay, card.paymentDay);
    return `Tagihan ${formatMonthTitle(item.period)} · jatuh tempo ${formatShortDate(due)}`;
  };

  const groupedSchedule = useMemo(() => {
    const map = new Map<string, typeof data.installments>();
    for (const item of data.installments) {
      if (item.accountClosed) continue;
      if (
        activeTab === "loan" &&
        (item.direction === "receivable" || item.accountKind !== "loan")
      ) {
        continue;
      }
      if (
        activeTab === "cards" &&
        (item.direction === "receivable" || item.accountKind !== "card_installment")
      ) {
        continue;
      }
      if (
        activeTab === "payroll" &&
        (item.direction === "receivable" || item.accountKind !== "payroll")
      ) {
        continue;
      }
      if (activeTab === "receivable" && item.direction !== "receivable") continue;
      const list = map.get(item.period) ?? [];
      list.push(item);
      map.set(item.period, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data.installments, activeTab]);

  const kpiSizeClass = (text: string) => {
    if (text.length >= 14) return "text-[1.35rem] sm:text-[1.5rem] 2xl:text-[1.7rem]";
    if (text.length >= 11) return "text-[1.5rem] sm:text-[1.65rem] 2xl:text-[1.85rem]";
    return "text-[1.7rem] sm:text-[1.9rem] 2xl:text-[2.1rem]";
  };

  const renderAccountCards = (accounts: DebtAccountDto[]) => (
    <div
      className={`grid gap-4 ${
        accounts.length === 1 ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
      }`}
    >
      {accounts.map((acc) => {
        const pct = acc.initialBalance
          ? Math.round((acc.paidAmount / acc.initialBalance) * 100)
          : 0;
        const isReceivable = acc.direction === "receivable";
        const hasInterest = acc.interestRateBps != null && acc.interestRateBps > 0;
        const kindLabel = KIND_BADGE_LABEL[acc.kind] ?? "Utang";
        const monthlyAmt = accountMonthlyAmount(acc, nextInstallmentByAccount);
        const nextInst = nextInstallmentByAccount.get(acc.id);

        return (
          <Card key={acc.id} className="space-y-4 p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-base font-bold text-[var(--foreground)]">
                    {acc.name}
                  </h3>
                  <Badge
                    tone={
                      isReceivable
                        ? "soft"
                        : acc.kind === "card_installment"
                          ? "highlight"
                          : "neutral"
                    }
                  >
                    {kindLabel}
                  </Badge>
                </div>
                <p className="text-xs text-[var(--muted-foreground)]">
                  {acc.lender} · {acc.paymentMethod}
                  {hasInterest && ` · Bunga ${(acc.interestRateBps! / 100).toFixed(1)}% p.a.`}
                </p>
              </div>

              <Badge
                tone={acc.kind === "payroll" ? "neutral" : "primary"}
                className="shrink-0 whitespace-nowrap"
              >
                {acc.totalInstallments > 0
                  ? `${acc.paidInstallments}/${acc.totalInstallments} angsuran`
                  : "Tenor Bebas"}
              </Badge>
            </div>

            {/* 3 Clear Figures: Cicilan/Bulan | Sisa Pokok | Jatuh Tempo Berikutnya */}
            <div className="grid grid-cols-2 gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:grid-cols-3">
              <div>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isReceivable ? "Cicilan Terima" : "Cicilan / Bulan"}
                </span>
                <p className="tabular-nums font-mono mt-1 text-sm font-extrabold text-[var(--foreground)] sm:text-base">
                  {monthlyAmt > 0 ? formatRupiah(monthlyAmt, isMasked) : "Fleksibel"}
                </p>
              </div>

              <div>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isReceivable ? "Sisa Piutang" : "Sisa Pokok"}
                </span>
                <p className="tabular-nums font-mono mt-1 text-sm font-extrabold text-[var(--foreground)] sm:text-base">
                  {formatRupiah(acc.remainingBalance, isMasked)}
                </p>
              </div>

              <div className="col-span-2 border-t border-[var(--border)] pt-2 sm:col-span-1 sm:border-t-0 sm:pt-0">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Jatuh Tempo
                </span>
                <p className="mt-1 text-sm font-bold text-[var(--foreground)]">
                  {nextInst ? formatShortDate(nextInst.dueDate) : "Lunas"}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <ProgressBar
                value={pct}
                tone={isReceivable ? "soft" : "primary"}
                label={`Progres pembayaran ${acc.name}`}
              />
              <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                <span>Terbayar {pct}%</span>
                <span className="tabular-nums font-mono">
                  {formatRupiah(acc.paidAmount, isMasked)} /{" "}
                  {formatRupiah(acc.initialBalance, isMasked)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
              <span className="text-xs font-medium text-[var(--muted-foreground)]">
                {acc.kind === "payroll"
                  ? "Otomatis dipotong dari gaji bulanan"
                  : acc.kind === "card_installment"
                    ? "Ditagihkan lewat statement bulanan CC"
                    : isReceivable
                      ? "Menunggu pembayaran kembali"
                      : "Pembayaran transfer mandiri"}
              </span>

              <div className="flex items-center gap-1.5">
                {acc.remainingBalance > 0 && acc.kind !== "payroll" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openPayoffModal(acc)}
                  >
                    Lunasi Sekaligus
                  </Button>
                )}

                {acc.remainingBalance === 0 && !acc.closed && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => closeMutation.mutate({ id: acc.id, closed: true })}
                  >
                    Tutup Akun
                  </Button>
                )}

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditingAccount(acc)}
                  title={
                    acc.kind === "card_installment" && !acc.walletId
                      ? "Edit & Tautkan ke Kartu Kredit"
                      : "Edit Utang & Jadwal Cicilan"
                  }
                  aria-label={`Edit ${acc.name}`}
                >
                  <EditIcon className="h-3.5 w-3.5" />
                  <span>
                    {acc.kind === "card_installment" && !acc.walletId ? "Tautkan" : "Edit"}
                  </span>
                </Button>

                <button
                  type="button"
                  onClick={() => setDeletingAccount(acc)}
                  aria-label={`Hapus ${acc.name}`}
                  title="Hapus Akun"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );

  const tabs: Array<{ id: DebtPageTab; label: string }> = [
    { id: "summary" as const, label: "Ringkasan" },
    { id: "loan" as const, label: `Pinjaman Tunai (${activeLoanAccounts.length})` },
    { id: "cards" as const, label: `Kartu Kredit (${cards.length})` },
    { id: "payroll" as const, label: `Utang Kantor (${activePayrollAccounts.length})` },
    { id: "receivable" as const, label: `Piutang Teman (${activeReceivableAccounts.length})` },
  ].filter((tab) => tab.id === "summary" || categoryCounts[tab.id] > 0);
  const hasAnyCategory = tabs.length > 1;

  const contextualHeaderCta: { label: string; onClick: () => void } =
    activeTab === "loan"
      ? {
          label: "Tambah Pinjaman Tunai",
          onClick: () => onOpenAddDebt({ direction: "payable", kind: "loan" }),
        }
      : activeTab === "cards"
        ? {
            label: "Tambah Cicilan CC",
            onClick: () => onOpenAddDebt({ direction: "payable", kind: "card_installment" }),
          }
        : activeTab === "payroll"
          ? {
              label: "Tambah Utang Kantor",
              onClick: () => onOpenAddDebt({ direction: "payable", kind: "payroll" }),
            }
          : activeTab === "receivable"
            ? {
                label: "Catat Piutang Teman",
                onClick: () => onOpenAddDebt({ direction: "receivable", kind: "receivable" }),
              }
            : {
                label: "Tambah Utang / Piutang",
                onClick: () => onOpenAddDebt(),
              };

  const unpaidCycleText = formatRupiah(unpaidManualCycleTotal, isMasked);
  const monthlyCommitmentText = formatRupiah(monthlyManualInstallmentTotal, isMasked);
  const totalKewajibanText = formatRupiah(totalKewajiban, isMasked);
  const cyclePaidPercent =
    totalManualCycleCommitment > 0
      ? Math.min(100, Math.round((paidManualCycleTotal / totalManualCycleCommitment) * 100))
      : 100;

  const isActiveCyclePrinted = activeCycle ? activeCycle.closingDate <= today : false;
  const isActiveCycleUnpaid = Boolean(
    activeCycle && !activeCycle.settled && activeCycle.remainingBill > 0,
  );

  return (
    <div className="space-y-6">
      {/* Top Editorial Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--foreground)] sm:text-[2.2rem]">
            Kartu &amp; <span className="text-[var(--color-accent)]">utang.</span>
          </h1>
        </div>
        <Button
          onClick={contextualHeaderCta.onClick}
          className="w-full justify-center gap-2 sm:w-auto"
        >
          <PlusIcon className="h-4 w-4" />
          <span>{contextualHeaderCta.label}</span>
        </Button>
      </div>

      {/* Row 1: 3 Anti-Calculator Bento KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Card 1 (Lavender): Sisa Bayar Siklus Ini */}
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
              Sisa Bayar Siklus Ini
            </span>
            <span className="text-xs font-bold opacity-80">
              {unpaidManualCount > 0 ? `${unpaidManualCount} belum lunas` : "Lunas"}
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-lavender-fg)] ${kpiSizeClass(unpaidCycleText)}`}
            >
              {unpaidCycleText}
            </p>
          </div>

          <div className="space-y-1.5">
            {totalManualCycleCommitment > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/15">
                <div
                  className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500"
                  style={{ width: `${Math.max(paidManualCycleTotal > 0 ? 8 : 0, cyclePaidPercent)}%` }}
                />
              </div>
            )}
            <p
              className="truncate text-xs font-semibold"
              style={{ color: "var(--bento-lavender-muted)" }}
            >
              {totalManualCycleCommitment > 0
                ? `Lunas ${formatRupiah(paidManualCycleTotal, isMasked)} dari ${formatRupiah(totalManualCycleCommitment, isMasked)}`
                : "Tidak ada tagihan manual di siklus ini"}
            </p>
          </div>
        </div>

        {/* Card 2 (Green): Komitmen Cicilan Tetap / Bulan */}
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
              Cicilan Tetap / Bulan
            </span>
            <span
              className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{ backgroundColor: "var(--bento-green-chip)" }}
            >
              Bayar Manual
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-green-fg)] ${kpiSizeClass(monthlyCommitmentText)}`}
            >
              {monthlyCommitmentText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-green-muted)" }}
          >
            {monthlyPayrollInstallment > 0
              ? `+ Potong gaji kantor ${formatRupiah(monthlyPayrollInstallment, isMasked)}/bln`
              : `Pinjaman ${formatRupiah(monthlyLoanInstallment, isMasked)} · CC ${formatRupiah(monthlyCcInstallment, isMasked)}`}
          </p>
        </div>

        {/* Card 3 (Sky Blue): Total Sisa Pokok Utang */}
        <div
          style={
            {
              "--color-text-primary": "var(--bento-sky-fg)",
            } as CSSProperties
          }
          className="bento-card-lift flex min-h-[172px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-5 text-[var(--bento-sky-fg)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider opacity-85">
              Total Sisa Pokok
            </span>
            <span className="text-xs font-bold opacity-80">
              {totalKewajiban === 0 && !isMasked ? "Bebas Utang" : "Jangka Panjang"}
            </span>
          </div>

          <div className="my-2 overflow-hidden">
            <p
              className={`bento-kpi-value font-extrabold text-[var(--bento-sky-fg)] ${kpiSizeClass(totalKewajibanText)}`}
            >
              {totalKewajibanText}
            </p>
          </div>

          <p
            className="truncate text-xs font-semibold"
            style={{ color: "var(--bento-sky-muted)" }}
          >
            {data.totals.remainingReceivable > 0
              ? `Piutang teman aktif ${formatRupiah(data.totals.remainingReceivable, isMasked)}`
              : "Gabungan pinjaman, limit CC & utang kantor"}
          </p>
        </div>
      </div>

      {/* Sub-Tab Navigation Bar */}
      {hasAnyCategory && (
        <div
          role="tablist"
          aria-label="Kategori utang, kartu kredit, dan piutang"
          className="no-scrollbar scroll-fade-x flex flex-nowrap items-center gap-2 overflow-x-auto border-b border-[var(--border)] pb-3 text-sm"
        >
          {tabs.map((tabItem) => {
            const isActive = activeTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tabItem.id)}
                className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-[10px] px-3.5 text-xs font-bold transition-all sm:text-sm ${
                  isActive
                    ? "bg-[var(--primary-solid)] text-[var(--primary-solid-foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                }`}
              >
                {tabItem.label}
              </button>
            );
          })}
        </div>
      )}

      {/* TAB: RINGKASAN (2-Column Bento: Checklist Siklus Ini | Ringkasan per Kategori) */}
      {activeTab === "summary" && (
        <div>
          {!hasAnyCategory ? (
            <StateView
              kind="empty"
              icon={<CardDebtIcon className="h-6 w-6" />}
              title="Belum Ada Utang atau Piutang"
              description="Catat pinjaman, cicilan, potong gaji, atau piutang teman supaya jadwal bayarnya terpantau."
              actionLabel="Tambah Utang / Piutang"
              onAction={() => onOpenAddDebt()}
            />
          ) : (
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
              {/* Left (7 cols): Checklist Pembayaran Siklus Gajian Ini */}
              <div className="lg:col-span-7">
                <Card className="space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
                    <div>
                      <h2 className="text-base font-extrabold text-[var(--foreground)]">
                        Checklist Tagihan Siklus Ini
                      </h2>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Periode gajian{" "}
                        {formatPeriodRangeLabel(data.gajianCycle.start, data.gajianCycle.end)}
                      </p>
                    </div>
                    <Badge tone={unpaidManualCount === 0 ? "soft" : "highlight"}>
                      {unpaidManualCount === 0
                        ? "Semua Lunas"
                        : `${unpaidManualCount} perlu dibayar`}
                    </Badge>
                  </div>

                  {checklistItems.length === 0 ? (
                    <p className="py-2 text-xs text-[var(--muted-foreground)]">
                      Tidak ada tagihan manual yang jatuh tempo di siklus gajian ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {checklistItems.map((item) => {
                        const days = daysUntil(item.dueDate, today);
                        const urgent = !item.isPaid && isDueUrgent(days);

                        return (
                          <div
                            key={item.key}
                            className={`flex items-center justify-between gap-3 py-3 ${
                              item.isPaid ? "opacity-75" : ""
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                aria-hidden="true"
                                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-xs font-bold ${
                                  item.isPaid
                                    ? "bg-[var(--color-success-muted)] text-[var(--color-on-success-muted)]"
                                    : urgent
                                      ? "bg-[var(--destructive)]/15 text-[var(--destructive)]"
                                      : "bg-[var(--surface)] text-[var(--muted-foreground)] border border-[var(--border)]"
                                }`}
                              >
                                {item.isPaid ? "✓" : "•"}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-bold text-[var(--foreground)]">
                                  {item.title}
                                </p>
                                <p className="truncate text-xs text-[var(--muted-foreground)]">
                                  {formatShortDate(item.dueDate)} ·{" "}
                                  {item.isPaid ? (
                                    <span className="font-semibold text-[var(--chart-income)]">
                                      Sudah dibayar
                                    </span>
                                  ) : (
                                    <span
                                      className={`whitespace-nowrap ${
                                        urgent
                                          ? "font-bold text-[var(--destructive)]"
                                          : "font-semibold"
                                      }`}
                                    >
                                      {dueCountdownLabel(days)}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2.5">
                              <span className="tabular-nums font-mono text-sm font-bold text-[var(--foreground)]">
                                {formatRupiah(
                                  item.isPaid ? item.totalAmount : item.remainingAmount,
                                  isMasked,
                                )}
                              </span>
                              {item.isPaid ? (
                                <Badge tone="soft">Lunas</Badge>
                              ) : item.type === "cc_bill" ? (
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    onPayCcCycle(
                                      item.cycleKey,
                                      item.unpaidInstallmentIds,
                                      item.walletId,
                                    )
                                  }
                                  className="min-h-[36px] px-3"
                                >
                                  Bayar
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  onClick={() => onPayInstallment(item.installmentId)}
                                  className="min-h-[36px] px-3"
                                >
                                  Bayar
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {cyclePayrollTotal > 0 && (
                    <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs">
                      <span className="text-[var(--muted-foreground)]">
                        Potong gaji kantor otomatis siklus ini
                      </span>
                      <strong className="tabular-nums font-mono font-bold text-[var(--foreground)]">
                        {formatRupiah(cyclePayrollTotal, isMasked)}
                      </strong>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
                    <span className="font-semibold text-[var(--muted-foreground)]">
                      Total komitmen manual{" "}
                      <strong className="tabular-nums font-mono text-[var(--foreground)]">
                        {formatRupiah(totalManualCycleCommitment, isMasked)}
                      </strong>
                    </span>
                    <span className="font-semibold text-[var(--muted-foreground)]">
                      Sisa transfer:{" "}
                      <strong
                        className={`tabular-nums font-mono text-sm font-extrabold ${
                          isMasked || unpaidManualCycleTotal === 0
                            ? "text-[var(--foreground)]"
                            : "text-[var(--highlight-text)]"
                        }`}
                      >
                        {formatRupiah(unpaidManualCycleTotal, isMasked)}
                      </strong>
                    </span>
                  </div>
                </Card>
              </div>

              {/* Right (5 cols): Ringkasan per Kategori (with Monthly Installment + Total Remaining) */}
              <div className="space-y-3 lg:col-span-5">
                {categoryCounts.cards > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("cards")}
                    className="bento-card-lift flex w-full flex-col gap-3 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 text-left transition-colors hover:border-[var(--color-accent)] sm:p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[var(--foreground)]">
                          Kartu Kredit
                        </h3>
                        <Badge tone="highlight">{cards.length} kartu</Badge>
                      </div>
                      <span className="text-xs font-bold text-[var(--primary)]">Kelola →</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-[12px] bg-[var(--surface)] p-3">
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          {unpaidPrintedCcTotal > 0 ? "Tagihan Cetak" : "Cicilan Tetap CC"}
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(
                            unpaidPrintedCcTotal > 0 ? unpaidPrintedCcTotal : monthlyCcInstallment,
                            isMasked,
                          )}
                        </p>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Limit Terpakai
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(data.totals.ccLimitUsed, isMasked)}
                        </p>
                      </div>
                    </div>
                  </button>
                )}

                {categoryCounts.loan > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("loan")}
                    className="bento-card-lift flex w-full flex-col gap-3 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 text-left transition-colors hover:border-[var(--color-accent)] sm:p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[var(--foreground)]">
                          Pinjaman Tunai
                        </h3>
                        <Badge tone="neutral">{activeLoanAccounts.length} akun</Badge>
                      </div>
                      <span className="text-xs font-bold text-[var(--primary)]">Detail →</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-[12px] bg-[var(--surface)] p-3">
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Cicilan / Bulan
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(monthlyLoanInstallment, isMasked)}
                        </p>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Sisa Pokok
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(loanRemaining, isMasked)}
                        </p>
                      </div>
                    </div>
                  </button>
                )}

                {categoryCounts.payroll > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("payroll")}
                    className="bento-card-lift flex w-full flex-col gap-3 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 text-left transition-colors hover:border-[var(--color-accent)] sm:p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[var(--foreground)]">
                          Utang Kantor
                        </h3>
                        <Badge tone="neutral">{activePayrollAccounts.length} akun</Badge>
                      </div>
                      <span className="text-xs font-bold text-[var(--primary)]">Detail →</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-[12px] bg-[var(--surface)] p-3">
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Potong Gaji / Bln
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(monthlyPayrollInstallment, isMasked)}
                        </p>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                          Sisa Pokok
                        </span>
                        <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--foreground)]">
                          {formatRupiah(payrollRemaining, isMasked)}
                        </p>
                      </div>
                    </div>
                  </button>
                )}

                {categoryCounts.receivable > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("receivable")}
                    className="bento-card-lift flex w-full flex-col gap-3 rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)] p-4 text-left transition-colors hover:border-[var(--color-accent)] sm:p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[var(--foreground)]">
                          Piutang Teman
                        </h3>
                        <Badge tone="soft">{activeReceivableAccounts.length} akun</Badge>
                      </div>
                      <span className="text-xs font-bold text-[var(--primary)]">Detail →</span>
                    </div>

                    <div className="rounded-[12px] bg-[var(--surface)] p-3">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
                        Total Sisa Piutang
                      </span>
                      <p className="tabular-nums font-mono mt-0.5 text-sm font-extrabold text-[var(--chart-income)]">
                        {formatRupiah(data.totals.remainingReceivable, isMasked)}
                      </p>
                    </div>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: PINJAMAN TUNAI */}
      {activeTab === "loan" && (
        <section className="space-y-3">
          {activeLoanAccounts.length === 0 ? (
            <StateView
              kind="empty"
              icon={<CardDebtIcon className="h-6 w-6" />}
              title="Tidak Ada Pinjaman Tunai Aktif"
              description="Semua pinjaman tunai sudah lunas atau belum ada yang dicatat."
              actionLabel="Catat Pinjaman Tunai"
              onAction={() => onOpenAddDebt({ direction: "payable", kind: "loan" })}
            />
          ) : (
            renderAccountCards(activeLoanAccounts)
          )}
        </section>
      )}

      {/* TAB: KARTU KREDIT */}
      {activeTab === "cards" && (
        <section className="space-y-4">
          {cards.length === 0 ? (
            <Card className="space-y-3 p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--surface)] text-[var(--muted-foreground)]">
                <CardDebtIcon className="h-6 w-6" />
              </div>
              <h3 className="text-base font-bold text-[var(--foreground)]">
                Belum Ada Kartu Kredit
              </h3>
              <p className="mx-auto max-w-md text-xs text-[var(--muted-foreground)]">
                Tambahkan dompet bertipe Kartu Kredit di menu Dompet untuk melacak limit, cicilan
                yang mengunci limit, siklus cetak tagihan, dan transaksi harian.
              </p>
            </Card>
          ) : (
            <Card className="space-y-5 p-5 sm:p-6">
              {/* Multi-CC Card Switcher Tabs */}
              {cards.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-3">
                  <span className="text-xs font-semibold text-[var(--muted-foreground)]">
                    Pilih Kartu:
                  </span>
                  {cards.map((c) => (
                    <button
                      key={c.walletId}
                      type="button"
                      onClick={() => {
                        setSelectedCardId(c.walletId);
                        setSelectedCycle(pickDefaultCardCycle(c, today, data.currentCcCycle));
                      }}
                      className={`min-h-[36px] rounded-[10px] px-3.5 text-xs font-bold transition-colors ${
                        activeCard?.walletId === c.walletId
                          ? "bg-[var(--hero)] text-[var(--hero-foreground)]"
                          : "border border-[var(--control-border)] hover:bg-[var(--surface)]"
                      }`}
                    >
                      {c.walletName}
                    </button>
                  ))}
                </div>
              )}

              {/* Card Limit Summary (Limit Terpakai & Sisa Limit Side-by-Side) */}
              <div className="space-y-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <BankBadge
                      provider={activeCardWallet?.provider ?? "other"}
                      name={activeCard?.walletName}
                    />
                    <div>
                      <h3 className="text-base font-extrabold text-[var(--foreground)]">
                        {activeCard?.walletName ?? "Kartu Kredit"}
                      </h3>
                      {activeCard && (
                        <p className="text-xs text-[var(--muted-foreground)]">
                          Tutup buku tgl {activeCard.cutoffDay} · Jatuh tempo tgl{" "}
                          {activeCard.paymentDay}
                        </p>
                      )}
                    </div>
                  </div>
                  <Badge tone={ccPercent >= 80 ? "danger" : ccPercent >= 50 ? "highlight" : "primary"}>
                    {ccPercent}% limit terpakai
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Limit Terpakai
                    </span>
                    <span className="tabular-nums font-mono text-2xl font-extrabold text-[var(--foreground)]">
                      {formatRupiah(activeCardUsed, isMasked)}
                    </span>
                  </div>
                  <div className="sm:text-right">
                    <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                      Sisa Limit Tersedia
                    </span>
                    <span className="tabular-nums font-mono text-xl font-bold text-[var(--muted-foreground)]">
                      {formatRupiah(activeCardAvailable, isMasked)}{" "}
                      <span className="text-xs font-semibold">
                        / {formatCompactRupiah(activeCardLimit, isMasked)}
                      </span>
                    </span>
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(100, ccPercent)}
                  aria-label={`Pemakaian limit ${activeCard?.walletName ?? "CC"}`}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--border)]/60"
                >
                  <div
                    style={{ width: `${Math.min(100, Math.max(activeCardUsed > 0 ? 4 : 0, ccPercent))}%` }}
                    className={`h-full rounded-full transition-all duration-300 ${
                      ccPercent >= 80
                        ? "bg-[var(--destructive)]"
                        : ccPercent >= 50
                          ? "bg-[var(--color-warning)]"
                          : "bg-[var(--color-accent)]"
                    }`}
                  />
                </div>
              </div>

              {/* Cycle Selector & Payment Action Bar (Prioritizes Printed Unpaid Statement!) */}
              <div className="space-y-3 border-t border-[var(--border)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-[var(--foreground)]">
                      Siklus Tagihan
                      <HelpTooltip
                        title="Siklus Tagihan Kartu Kredit"
                        content="Tagihan yang sudah tutup buku berstatus Perlu Dibayar sebelum jatuh tempo. Siklus yang belum tutup buku berstatus Tagihan Berjalan dan akan ditagihkan bulan berikutnya."
                      />
                    </span>
                    <div className="min-w-[260px]">
                      <Selector
                        label="Siklus Tagihan Kartu Kredit"
                        isLabelHidden
                        value={activeCycle?.cycleKey ?? ""}
                        onChange={(val) => {
                          if (val) setSelectedCycle(val);
                        }}
                        width="100%"
                        options={visibleCycles.map((c) => {
                          const isPrinted = c.closingDate <= today;
                          const isSettled = c.settled || c.remainingBill === 0;
                          const statusSuffix = isSettled
                            ? "Lunas"
                            : isPrinted
                              ? `Perlu Dibayar · ${formatRupiah(c.remainingBill, isMasked)}`
                              : `Berjalan · ${formatRupiah(c.remainingBill, isMasked)}`;
                          return {
                            value: c.cycleKey,
                            label: `${formatMonthTitle(c.cycleKey)} (${statusSuffix})`,
                          };
                        })}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeCycle && isActiveCycleUnpaid && isActiveCyclePrinted && (
                      <Button
                        onClick={() =>
                          onPayCcCycle(
                            activeCycle.cycleKey,
                            activeCycle.unpaidInstallmentIds,
                            activeCard?.walletId,
                          )
                        }
                        className="gap-2"
                      >
                        <CheckIcon className="h-4 w-4" />
                        <span>
                          Bayar Tagihan ({formatRupiah(activeCycle.remainingBill, isMasked)})
                        </span>
                      </Button>
                    )}

                    {activeCycle && isActiveCycleUnpaid && !isActiveCyclePrinted && (
                      <>
                        <Badge tone="neutral">Belum Tutup Buku</Badge>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            onPayCcCycle(
                              activeCycle.cycleKey,
                              activeCycle.unpaidInstallmentIds,
                              activeCard?.walletId,
                            )
                          }
                        >
                          Bayar Lebih Awal
                        </Button>
                      </>
                    )}

                    {activeCycle && !isActiveCycleUnpaid && (
                      <Badge tone="soft" className="gap-1.5 px-3 py-1">
                        <CheckIcon className="h-3.5 w-3.5" />
                        <span>Tagihan Lunas</span>
                      </Badge>
                    )}
                  </div>
                </div>

                {activeCycle && isActiveCycleUnpaid && (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {!isActiveCyclePrinted ? (
                      <>
                        Tagihan berjalan (belum cetak) · tutup buku{" "}
                        <strong className="text-[var(--foreground)]">
                          {formatShortDate(activeCycle.closingDate)}
                        </strong>{" "}
                        · jatuh tempo {formatShortDate(activeCycle.dueDate)}
                      </>
                    ) : (
                      <>
                        Tagihan sudah cetak · jatuh tempo{" "}
                        <strong className="text-[var(--foreground)]">
                          {formatShortDate(activeCycle.dueDate)}
                        </strong>{" "}
                        ·{" "}
                        <span
                          className={
                            isDueUrgent(daysUntil(activeCycle.dueDate, today))
                              ? "font-bold text-[var(--destructive)]"
                              : "font-semibold text-[var(--foreground)]"
                          }
                        >
                          {dueCountdownLabel(daysUntil(activeCycle.dueDate, today))}
                        </span>
                      </>
                    )}
                  </p>
                )}

                {/* Always-visible 3-column cycle breakdown whenever activeCycle has any spend/bill */}
                {activeCycle && activeCycle.totalBill > 0 && (
                  <div className="grid grid-cols-1 gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Belanja Harian + Biaya Bank
                      </p>
                      <p className="tabular-nums font-mono mt-0.5 text-base font-bold text-[var(--foreground)]">
                        {formatRupiah(activeCycle.dailyTotal, isMasked)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[var(--muted-foreground)]">Cicilan Bulanan CC</p>
                      <p className="tabular-nums font-mono mt-0.5 text-base font-bold text-[var(--foreground)]">
                        {formatRupiah(activeCycle.installmentTotal, isMasked)}
                      </p>
                    </div>
                    <div>
                      <p className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
                        {activeCycle.remainingBill < activeCycle.totalBill
                          ? "Sisa Tagihan Siklus"
                          : "Total Tagihan Siklus"}
                        <HelpTooltip
                          title="Fasilitas Bebas Bunga"
                          content="Bayar lunas total tagihan sebelum tanggal jatuh tempo untuk menikmati 100% bebas bunga dari bank penerbit."
                        />
                      </p>
                      <p className="tabular-nums font-mono mt-0.5 text-base font-extrabold text-[var(--primary)]">
                        {formatRupiah(activeCycle.remainingBill, isMasked)}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Sub-section A: Cicilan Kartu Kredit Aktif on this card */}
              <div className="space-y-3 border-t border-[var(--border)] pt-4">
                {activeCardSpecificInstallments.length === 0 ? (
                  <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                    <span className="font-bold text-[var(--foreground)]">Cicilan Aktif (0)</span>
                    <span>Belum ada cicilan tetap di kartu ini</span>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-expanded={showCardInstallments}
                      onClick={toggleCardInstallments}
                      className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left"
                    >
                      <span className="text-sm font-bold text-[var(--foreground)]">
                        Cicilan Aktif ({activeCardSpecificInstallments.length})
                      </span>
                      <span className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold">
                        <span className="tabular-nums font-mono text-[var(--muted-foreground)]">
                          sisa pokok {formatRupiah(cardInstallmentsRemaining, isMasked)}
                        </span>
                        <span className="text-[var(--primary)]">
                          {showCardInstallments ? "▲" : "▼"}
                        </span>
                      </span>
                    </button>
                    {showCardInstallments && renderAccountCards(activeCardSpecificInstallments)}
                  </>
                )}
              </div>

              {/* Sub-section B: CC Daily Transactions in Cycle */}
              <div className="space-y-2 border-t border-[var(--border)] pt-4">
                {cycleTransactions.length === 0 ? (
                  <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                    <span className="font-bold text-[var(--foreground)]">Transaksi Harian (0)</span>
                    <span>Tidak ada belanja harian pada siklus ini</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={showCardTransactions}
                    onClick={toggleCardTransactions}
                    className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left"
                  >
                    <span className="text-sm font-bold text-[var(--foreground)]">
                      Transaksi Harian ({cycleTransactions.length})
                    </span>
                    <span className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold">
                      <span className="tabular-nums font-mono text-[var(--muted-foreground)]">
                        {formatRupiah(cycleTransactionsTotal, isMasked)}
                      </span>
                      <span className="text-[var(--primary)]">
                        {showCardTransactions ? "▲" : "▼"}
                      </span>
                    </span>
                  </button>
                )}
                {cycleTransactions.length > 0 && showCardTransactions && (
                  <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[12px] border border-[var(--border)]">
                    {cycleTransactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-[var(--surface)]"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--foreground)]">
                              {tx.merchant}
                            </span>
                            {tx.isConvertedToInstallment && (
                              <Badge tone="soft">Sudah Jadi Cicilan</Badge>
                            )}
                          </div>
                          <p className="text-xs text-[var(--muted-foreground)]">
                            {formatShortDate(tx.transactionDate)} · {tx.category}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="tabular-nums font-mono text-sm font-bold">
                            {formatRupiah(tx.amount, isMasked)}
                          </span>
                          {!tx.isConvertedToInstallment && tx.category !== "Biaya Bank" && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenSplitPay({
                                  id: tx.id,
                                  merchant: tx.merchant,
                                  amount: tx.amount,
                                  transactionDate: tx.transactionDate,
                                })
                              }
                              aria-label={`Ubah ${tx.merchant} menjadi cicilan bulanan`}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-[9px] border border-[var(--control-border)] px-2.5 text-xs font-semibold transition-colors hover:bg-[var(--surface)]"
                            >
                              <SplitPayIcon className="h-3.5 w-3.5" />
                              <span>Ubah Jadi Cicilan</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          )}

          {/* Fallback if there are unlinked card_installment accounts when cards.length === 0 */}
          {cards.length === 0 && activeCardInstallments.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[var(--foreground)]">
                Cicilan Kartu Kredit Belum Tertaut ({activeCardInstallments.length})
              </h3>
              {renderAccountCards(activeCardInstallments)}
            </div>
          )}
        </section>
      )}

      {/* TAB: UTANG KANTOR / POTONGAN GAJI */}
      {activeTab === "payroll" && (
        <section className="space-y-3">
          {activePayrollAccounts.length === 0 ? (
            <StateView
              kind="empty"
              icon={<CardDebtIcon className="h-6 w-6" />}
              title="Tidak Ada Utang Kantor Aktif"
              description="Belum ada potongan gaji atau pinjaman kantor aktif saat ini."
              actionLabel="Catat Utang Kantor"
              onAction={() => onOpenAddDebt({ direction: "payable", kind: "payroll" })}
            />
          ) : (
            renderAccountCards(activePayrollAccounts)
          )}
        </section>
      )}

      {/* TAB: PIUTANG TEMAN */}
      {activeTab === "receivable" && (
        <section className="space-y-3">
          {activeReceivableAccounts.length === 0 ? (
            <StateView
              kind="empty"
              icon={<CardDebtIcon className="h-6 w-6" />}
              title="Tidak Ada Piutang Aktif"
              description="Semua pinjaman atau talangan teman sudah lunas, atau Anda belum pernah mencatat piutang."
              actionLabel="Catat Piutang / Talangan"
              onAction={() => onOpenAddDebt({ direction: "receivable", kind: "receivable" })}
            />
          ) : (
            renderAccountCards(activeReceivableAccounts)
          )}
        </section>
      )}

      {/* Collapsible Closed Accounts */}
      {closedAccounts.length > 0 && (
        <div className="pt-1">
          <button
            type="button"
            aria-expanded={showClosed}
            onClick={() => setShowClosed((v) => !v)}
            className="flex min-h-[38px] items-center gap-1.5 text-xs font-semibold text-[var(--primary)] hover:underline"
          >
            <span>
              {showClosed ? "Sembunyikan" : "Tampilkan"} Riwayat Akun Ditutup (
              {closedAccounts.length})
            </span>
            <span>{showClosed ? "▲" : "▼"}</span>
          </button>

          {showClosed && (
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {closedAccounts.map((acc) => (
                <Card key={acc.id} className="space-y-2 rounded-[16px] p-4 opacity-80">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-[var(--foreground)]">{acc.name}</h3>
                        <Badge tone="neutral">{KIND_BADGE_LABEL[acc.kind] ?? "Utang"}</Badge>
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        Total lunas {formatRupiah(acc.initialBalance, isMasked)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => closeMutation.mutate({ id: acc.id, closed: false })}
                      >
                        Buka Lagi
                      </Button>
                      <button
                        type="button"
                        onClick={() => setDeletingAccount(acc)}
                        aria-label={`Hapus ${acc.name}`}
                        title="Hapus Akun"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Monthly Installment Schedule Accordion (per category tab) */}
      {activeTab !== "summary" && groupedSchedule.length > 0 && (
        <details className="group mt-4 overflow-hidden rounded-[var(--radius-container)] border border-[var(--border)] bg-[var(--card)]">
          <summary className="flex cursor-pointer select-none items-center justify-between gap-2 p-4 text-sm font-bold transition-colors hover:bg-[var(--surface)] sm:text-base">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <ClockIcon className="h-4 w-4 shrink-0 text-[var(--primary)]" />
              <span>Jadwal Angsuran Bulanan ({groupedSchedule.length} Bulan)</span>
              <HelpTooltip
                title="Jadwal Angsuran Bulanan"
                content="Rincian jadwal cicilan kewajiban atau piutang pada tiap bulan. Untuk Cicilan CC, angsuran otomatis masuk ke tagihan statement kartu kredit bulan terkait."
              />
            </span>
            <span className="shrink-0 whitespace-nowrap text-xs font-semibold text-[var(--primary)] group-open:hidden">
              Buka Jadwal ▼
            </span>
            <span className="hidden shrink-0 whitespace-nowrap text-xs font-semibold text-[var(--muted-foreground)] group-open:inline">
              Tutup ▲
            </span>
          </summary>
          <div className="border-t border-[var(--border)] p-4 pt-3">
            <div className="space-y-4 border-l-2 border-[var(--border)] pl-4">
              {groupedSchedule.map(([period, rows]) => {
                const totalMonth = rows.reduce((sum, r) => sum + r.plannedAmount, 0);
                return (
                  <div key={period} className="relative">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[23px] top-3 h-3 w-3 rounded-full border-2 border-[var(--card)] bg-[var(--primary)]"
                    />
                    <Card className="overflow-hidden rounded-[14px] p-0">
                      <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
                        <strong className="text-sm font-bold text-[var(--foreground)]">
                          {formatMonthTitle(period)}
                        </strong>
                        <span className="tabular-nums font-mono text-sm font-bold text-[var(--foreground)]">
                          {formatRupiah(totalMonth, isMasked)}
                        </span>
                      </div>
                      <div className="divide-y divide-[var(--border)]">
                        {rows.map((item) => {
                          const isReceivable = item.direction === "receivable";
                          const isLinkedCcInstallment =
                            item.accountKind === "card_installment" && cards.length > 0;

                          return (
                            <div
                              key={item.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-[var(--surface)]"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-bold text-[var(--foreground)]">
                                    {item.accountName}
                                  </span>
                                  {item.accountKind === "payroll" ? (
                                    <Badge tone="neutral">Auto Potong Gaji</Badge>
                                  ) : (
                                    <>
                                      <Badge tone={isReceivable ? "soft" : "neutral"}>
                                        {KIND_BADGE_LABEL[item.accountKind] ??
                                          (isReceivable ? "Tagih Piutang" : "Bayar Utang")}
                                      </Badge>
                                      {item.status === "paid" ? (
                                        <Badge tone="soft">Lunas</Badge>
                                      ) : (
                                        <Badge tone="highlight">Belum Lunas</Badge>
                                      )}
                                    </>
                                  )}
                                </div>
                                <p className="text-xs text-[var(--muted-foreground)]">
                                  {cardBillLabel(item) ??
                                    `Jatuh tempo ${formatShortDate(item.dueDate)}`}{" "}
                                  · {item.lender}
                                </p>
                              </div>

                              <div className="flex items-center gap-2.5">
                                <span className="tabular-nums font-mono text-sm font-bold text-[var(--foreground)]">
                                  {formatRupiah(item.actualAmount ?? item.plannedAmount, isMasked)}
                                </span>

                                {isLinkedCcInstallment ? (
                                  item.status === "upcoming" && (
                                    <span className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--muted-foreground)]">
                                      Masuk Tagihan {formatMonthTitle(item.period)}
                                    </span>
                                  )
                                ) : (
                                  <>
                                    {item.accountKind !== "payroll" && item.status === "upcoming" && (
                                      <Button
                                        size="sm"
                                        onClick={() => onPayInstallment(item.id)}
                                        className="min-h-[34px] px-3 text-xs"
                                      >
                                        {isReceivable ? "Terima" : "Bayar"}
                                      </Button>
                                    )}
                                    {item.accountKind !== "payroll" && item.status === "paid" && (
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        disabled={unsettleMutation.isPending}
                                        onClick={() => unsettleMutation.mutate(item.id)}
                                        className="min-h-[34px] px-3 text-xs"
                                      >
                                        Batal Lunas
                                      </Button>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      )}

      {/* Early Payoff Modal (Pelunasan Dipercepat & Potong Saldo Dompet) */}
      {payoffTarget && (
        <ModalSheet
          open={Boolean(payoffTarget)}
          onClose={() => setPayoffTarget(null)}
          title={`Pelunasan Dipercepat: ${payoffTarget.name}`}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPayoffTarget(null)}>
                Batal
              </Button>
              <Button
                onClick={() => payoffMutation.mutate()}
                disabled={
                  payoffMutation.isPending ||
                  (payoffTarget.direction !== "receivable" &&
                    Boolean(
                      selectedPayoffWallet &&
                        selectedPayoffWallet.balance <
                          (parsePositiveInt(payoffAmountInput) || payoffTarget.remaining),
                    ))
                }
              >
                {payoffMutation.isPending ? "Memproses..." : "Konfirmasi Lunasi Sekarang"}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-xs text-[var(--muted-foreground)] sm:text-sm">
              {payoffTarget.direction === "receivable"
                ? `Tutup dan catat penerimaan seluruh sisa piutang dari ${payoffTarget.lender}. Dana akan otomatis ditambahkan ke saldo dompet pilihan.`
                : `Lunasi seluruh sisa pinjaman pada ${payoffTarget.lender} sekaligus dan tutup seluruh jadwal cicilan mendatang.`}
            </p>

            {/* Interest Savings Note */}
            {payoffTarget.interestRateBps != null && payoffTarget.interestRateBps > 0 && (
              <div className="flex items-start gap-2 rounded-[12px] border border-[var(--color-border-success)]/40 bg-[var(--color-success-muted)]/40 p-3 text-xs text-[var(--color-on-success-muted)]">
                <LightbulbIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-text-success)]" />
                <span>
                  <strong>Info Penghematan:</strong> Pinjaman ini memiliki bunga{" "}
                  {(payoffTarget.interestRateBps / 100).toFixed(1)}% p.a. Pelunasan sisa pokok lebih
                  awal akan membebaskan Anda dari beban bunga pada bulan-bulan berikutnya.
                </span>
              </div>
            )}

            <Selector
              label={
                payoffTarget.direction === "receivable"
                  ? "Pilih Dompet Penerima Dana (Saldo bertambah)"
                  : "Pilih Dompet Sumber Pembayaran (Saldo berkurang)"
              }
              value={String(payoffWalletId)}
              onChange={(val) => {
                if (val) setPayoffWalletId(Number(val));
              }}
              width="100%"
              options={liquidWallets.map((w) => ({
                value: String(w.id),
                label: `${w.name} - Saldo: ${formatRupiah(w.balance, isMasked)}`,
              }))}
            />

            {payoffTarget.direction !== "receivable" &&
              selectedPayoffWallet &&
              selectedPayoffWallet.balance <
                (parsePositiveInt(payoffAmountInput) || payoffTarget.remaining) && (
                <Banner
                  status="error"
                  title="Saldo Dompet Tidak Mencukupi!"
                  description={`Saldo ${selectedPayoffWallet.name} saat ini ${formatRupiah(selectedPayoffWallet.balance, isMasked)}, sedangkan pelunasan sebesar ${formatRupiah(parsePositiveInt(payoffAmountInput) || payoffTarget.remaining, isMasked)}. Pembayaran tidak dapat diproses.`}
                  collapsible={false}
                />
              )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <RupiahInput
                label="Nominal Pelunasan (Rp)"
                value={payoffAmountInput}
                onChange={setPayoffAmountInput}
              />

              <DateInput
                label="Tanggal Pelunasan"
                value={toIsoDate(payoffDate)}
                onChange={(val) => setPayoffDate(val ?? "")}
                width="100%"
              />
            </div>

            {payoffError && <Banner status="error" title={payoffError} collapsible={false} />}
          </div>
        </ModalSheet>
      )}

      {/* Edit Debt Account & Installment Schedule Modal */}
      <EditDebtModal
        account={editingAccount}
        installments={data.installments}
        wallets={data.wallets}
        cards={cards}
        onClose={() => setEditingAccount(null)}
        onSuccess={onToast}
      />

      {/* Delete Debt Account Confirmation Modal */}
      {deletingAccount && (
        <ModalSheet
          open={Boolean(deletingAccount)}
          onClose={() => setDeletingAccount(null)}
          title={`Hapus ${deletingAccount.direction === "receivable" ? "Piutang" : "Utang"}?`}
          footer={
            <div className="flex items-center justify-end gap-2.5">
              <Button
                variant="ghost"
                onClick={() => setDeletingAccount(null)}
                disabled={deleteMutation.isPending}
              >
                Batal
              </Button>
              <Button
                variant="danger"
                onClick={() => deleteMutation.mutate(deletingAccount.id)}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? "Menghapus..." : "Ya, Hapus Akun"}
              </Button>
            </div>
          }
        >
          <div className="space-y-2 rounded-[14px] border border-[var(--destructive)]/20 bg-[var(--destructive)]/5 p-4 text-sm text-[var(--foreground)]">
            <p>
              Apakah Anda yakin ingin menghapus akun <strong>{deletingAccount.name}</strong> (
              {deletingAccount.lender})?
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Menghapus akun ini akan menghapus kartu{" "}
              {deletingAccount.direction === "receivable" ? "piutang" : "utang"} beserta jadwal
              angsurannya, sedangkan riwayat transaksi yang sudah tercatat dan saldo dompet tidak
              berubah. Jika ingin mengembalikan saldo dompet, gunakan Batal Lunas pada angsuran atau
              hapus transaksi terkait di halaman Transaksi.
            </p>
          </div>
        </ModalSheet>
      )}
    </div>
  );
}
