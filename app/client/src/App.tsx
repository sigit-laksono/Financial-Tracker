import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Theme } from "@astryxdesign/core/theme";
import { defaultThemeSlug, themes } from "../../astryx-themes";
import type { CycleMode, DebtDirection, DebtKind } from "../../shared/src/types";
import { api, ApiError, type DashboardDto, type TransactionDto, type WalletDto } from "./lib/api";
import { currentPeriodForCycle } from "./lib/format";
import { AddDebtModal } from "./components/AddDebtModal";
import {
  AssetIcon,
  BudgetIcon,
  CardDebtIcon,
  EyeIcon,
  EyeOffIcon,
  GoalsIcon,
  LockIcon,
  MenuIcon,
  MoonIcon,
  OverviewIcon,
  PlusIcon,
  SettingsIcon,
  SunIcon,
  TransactionsIcon,
  WalletIcon,
} from "./components/Icons";
import { usePrivacyMode } from "./lib/usePrivacyMode";
import { LockScreen } from "./components/LockScreen";
import { QuickAddSheet, type QuickAddMode } from "./components/QuickAddSheet";
import { ReceiveSalaryModal } from "./components/ReceiveSalaryModal";
import { ReconcileModal } from "./components/ReconcileModal";
import { OnboardingModal } from "./components/OnboardingModal";
import { SplitPayModal, type SplitPayTarget } from "./components/SplitPayModal";
import { Badge, Button, ErrorBoundary, ModalSheet, StateView, Toast } from "./components/UI";
import { OverviewPage } from "./pages/OverviewPage";
import type { ThemePref } from "./pages/SettingsPage";
import { INITIAL_TRANSACTION_FILTERS, type TransactionFiltersState } from "./lib/filters";

const WalletsPage = lazy(() =>
  import("./pages/WalletsPage").then((m) => ({ default: m.WalletsPage })),
);
const TransactionsPage = lazy(() =>
  import("./pages/TransactionsPage").then((m) => ({ default: m.TransactionsPage })),
);
const BudgetPage = lazy(() =>
  import("./pages/BudgetPage").then((m) => ({ default: m.BudgetPage })),
);
const GoalsPage = lazy(() => import("./pages/GoalsPage").then((m) => ({ default: m.GoalsPage })));
const AssetsPage = lazy(() =>
  import("./pages/AssetsPage").then((m) => ({ default: m.AssetsPage })),
);
const DebtsPage = lazy(() => import("./pages/DebtsPage").then((m) => ({ default: m.DebtsPage })));
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

type TabId =
  | "overview"
  | "wallets"
  | "transactions"
  | "budget"
  | "goals"
  | "assets"
  | "debts"
  | "settings";

function applyDarkClass(isDark: boolean): void {
  document.documentElement.classList.toggle("dark", isDark);
}

export function App() {
  const queryClient = useQueryClient();
  const { isMasked, toggle: togglePrivacy } = usePrivacyMode();
  const [tab, setTab] = useState<TabId>("overview");
  const [cycle, setCycle] = useState<CycleMode>("gajian");
  const [period, setPeriod] = useState<string>(() => currentPeriodForCycle("gajian"));
  const [txFilters, setTxFilters] = useState<TransactionFiltersState>(INITIAL_TRANSACTION_FILTERS);
  const [theme, setTheme] = useState<ThemePref>(() => {
    const saved = localStorage.getItem("ft-theme");
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
  });
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false,
  );
  const [pinBannerDismissed, setPinBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ft-pin-banner-dismissed") === "true";
    } catch {
      return false;
    }
  });

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddMode, setQuickAddMode] = useState<QuickAddMode>("expense");
  const [quickAddInitialWalletId, setQuickAddInitialWalletId] = useState<number | null>(null);
  const [editingTx, setEditingTx] = useState<TransactionDto | null>(null);
  const [preselectedInstIds, setPreselectedInstIds] = useState<number[]>([]);
  const [preselectedCcCycle, setPreselectedCcCycle] = useState("");
  const [preselectedCcWalletId, setPreselectedCcWalletId] = useState<number | undefined>(undefined);
  const [splitPayTarget, setSplitPayTarget] = useState<SplitPayTarget | null>(null);
  const [addDebtOpen, setAddDebtOpen] = useState(false);
  const [addDebtDefaults, setAddDebtDefaults] = useState<{
    direction: DebtDirection;
    kind: DebtKind;
  }>({ direction: "payable", kind: "loan" });
  const [receiveSalaryOpen, setReceiveSalaryOpen] = useState(false);
  const [reconcileWallet, setReconcileWallet] = useState<WalletDto | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sideNavCollapsed, setSideNavCollapsed] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef<number | null>(null);
  const syncedCyclesRef = useRef<Set<string>>(new Set());
  const prevCycleSettingsRef = useRef<{ gajianStartDay: number; cardCutoffDay: number } | null>(
    null,
  );

  const isDarkActive = theme === "dark" || (theme === "system" && systemDark);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    localStorage.setItem("ft-theme", theme);
    applyDarkClass(isDarkActive);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", isDarkActive ? "#111115" : "#ffffff");
    }
  }, [theme, isDarkActive]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast("");
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  const [lockPending, setLockPending] = useState(false);
  const lockSession = async () => {
    if (lockPending) return;
    setLockPending(true);
    try {
      await api.logout();
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth-status",
      });
      await queryClient.invalidateQueries({ queryKey: ["auth-status"] });
    } catch {
      showToast("Gagal mengunci sesi. Periksa koneksi lalu coba lagi.");
    } finally {
      setLockPending(false);
    }
  };

  const authQuery = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.getAuthStatus,
    retry: false,
  });

  const isAuthenticated = authQuery.data?.authenticated === true;
  const pinConfigured = authQuery.data?.pinConfigured === true;

  useEffect(() => {
    if (!isAuthenticated) return;
    const syncKey = cycle === "cc" ? `cc:${period}` : "daily";
    if (syncedCyclesRef.current.has(syncKey)) return;
    syncedCyclesRef.current.add(syncKey);

    api
      .syncLedger(cycle === "cc" ? { cycleKey: period } : {})
      .then((res) => {
        if (res.feesInserted > 0 || res.payrollSettled > 0) {
          queryClient.invalidateQueries({ queryKey: ["dashboard"] });
          queryClient.invalidateQueries({ queryKey: ["debts"] });
          queryClient.invalidateQueries({ queryKey: ["net-worth-summary"] });
        }
      })
      .catch(() => {
        // Daily sync failure does not block read-only UI rendering.
      });
  }, [isAuthenticated, cycle, period, queryClient]);

  const dashboardQuery = useQuery({
    queryKey: ["dashboard", cycle, period],
    queryFn: () => api.getDashboard(cycle, period),
    enabled: isAuthenticated,
    retry: (count, err) => {
      if (err instanceof ApiError && err.status === 401) return false;
      return count < 1;
    },
  });

  const debtsQuery = useQuery({
    queryKey: ["debts"],
    queryFn: api.getDebts,
    enabled: isAuthenticated,
    retry: (count, err) => {
      if (err instanceof ApiError && err.status === 401) return false;
      return count < 1;
    },
  });

  useEffect(() => {
    const err = dashboardQuery.error ?? debtsQuery.error;
    if (err instanceof ApiError && err.status === 401) {
      queryClient.invalidateQueries({ queryKey: ["auth-status"] });
    }
  }, [dashboardQuery.error, debtsQuery.error, queryClient]);

  const gajianStartDay = dashboardQuery.data?.settings.gajianStartDay;
  const cardCutoffDay = dashboardQuery.data?.settings.cardCutoffDay;

  useEffect(() => {
    if (gajianStartDay === undefined || cardCutoffDay === undefined) return;
    const prev = prevCycleSettingsRef.current;
    if (
      prev === null ||
      prev.gajianStartDay !== gajianStartDay ||
      prev.cardCutoffDay !== cardCutoffDay
    ) {
      prevCycleSettingsRef.current = { gajianStartDay, cardCutoffDay };
      setPeriod(currentPeriodForCycle(cycle, gajianStartDay, cardCutoffDay));
    }
  }, [gajianStartDay, cardCutoffDay, cycle]);

  useEffect(() => {
    if (!isAuthenticated || !dashboardQuery.data) return;
    const completed = localStorage.getItem("ft-onboarding-completed");
    if (completed) return;

    if (dashboardQuery.data.needsOnboarding) {
      setOnboardingOpen(true);
    } else {
      localStorage.setItem("ft-onboarding-completed", "true");
    }
  }, [isAuthenticated, dashboardQuery.data]);

  const handleCycleChange = (next: CycleMode) => {
    setCycle(next);
    const s = dashboardQuery.data?.settings;
    setPeriod(currentPeriodForCycle(next, s?.gajianStartDay ?? 25, s?.cardCutoffDay ?? 20));
    setTxFilters((prev) => ({ ...prev, weekChoice: "all" }));
  };

  const handlePeriodChange = (nextPeriod: string) => {
    setPeriod(nextPeriod);
    setTxFilters((prev) => ({ ...prev, weekChoice: "all" }));
  };

  const openQuickAdd = useCallback(
    (mode: QuickAddMode = "expense", initialWalletId?: number | null) => {
      setEditingTx(null);
      setPreselectedInstIds([]);
      setPreselectedCcCycle("");
      setPreselectedCcWalletId(undefined);
      setQuickAddInitialWalletId(initialWalletId ?? null);
      setQuickAddMode(mode);
      setQuickAddOpen(true);
    },
    [],
  );

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (e.key.toLowerCase() !== "n") return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      if (!isAuthenticated || !dashboardQuery.data) return;

      e.preventDefault();
      openQuickAdd("expense");
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isAuthenticated, dashboardQuery.data, openQuickAdd]);

  const openPayInstallment = (installmentId: number) => {
    setEditingTx(null);
    setQuickAddInitialWalletId(null);
    setPreselectedCcCycle("");
    setPreselectedCcWalletId(undefined);
    setPreselectedInstIds([installmentId]);
    setQuickAddMode("settle");
    setQuickAddOpen(true);
  };

  const openPayCcCycle = (cycleKey: string, installmentIds: number[], ccWalletId?: number) => {
    setEditingTx(null);
    setQuickAddInitialWalletId(null);
    setPreselectedCcCycle(cycleKey);
    setPreselectedCcWalletId(ccWalletId);
    setPreselectedInstIds(installmentIds);
    setQuickAddMode("settle");
    setQuickAddOpen(true);
  };

  const openAddDebt = (opts?: { direction?: DebtDirection; kind?: DebtKind }) => {
    setAddDebtDefaults({
      direction: opts?.direction ?? "payable",
      kind: opts?.kind ?? (opts?.direction === "receivable" ? "receivable" : "loan"),
    });
    setAddDebtOpen(true);
  };

  const nextCycleTheme = (): ThemePref => {
    if (theme === "light") return "dark";
    if (theme === "dark") return "system";
    return "light";
  };

  const themeLabel =
    theme === "system"
      ? isDarkActive
        ? "Tema: Gelap (Sistem)"
        : "Tema: Terang (Sistem)"
      : theme === "dark"
        ? "Tema: Gelap"
        : "Tema: Terang";

  const renderWithTheme = (content: ReactNode) => (
    <Theme theme={themes[defaultThemeSlug]} mode={theme}>
      {content}
    </Theme>
  );

  if (authQuery.isPending) {
    return renderWithTheme(
      <AppShell variant="wash" height="fill" contentPadding={6}>
        <div className="mx-auto max-w-md pt-10">
          <StateView
            kind="loading"
            title="Memeriksa sesi..."
            description="Menghubungkan ke server Financial Tracker."
          />
        </div>
      </AppShell>,
    );
  }

  if (authQuery.error) {
    return renderWithTheme(
      <AppShell variant="wash" height="fill" contentPadding={6}>
        <div className="mx-auto max-w-md pt-10">
          <StateView
            kind="error"
            title="Server tidak terjangkau"
            description="Pastikan server backend berjalan dan coba muat ulang."
            actionLabel="Coba Lagi"
            onAction={() => authQuery.refetch()}
          />
        </div>
      </AppShell>,
    );
  }

  if (!isAuthenticated) {
    return renderWithTheme(
      <LockScreen
        mode={pinConfigured ? "unlock" : "setup"}
        isDarkActive={isDarkActive}
        onToggleTheme={() => setTheme(nextCycleTheme())}
        onUnlocked={async () => {
          syncedCyclesRef.current.clear();
          await queryClient.invalidateQueries();
        }}
      />,
    );
  }

  const tabSuspenseFallback = (
    <StateView kind="loading" title="Memuat halaman..." description="Menyiapkan tampilan tab." />
  );

  const fallbackDashboardData = {
    cycle,
    period,
    periodStart: "",
    periodEnd: "",
    currentCcCycle: "",
    availablePeriods: [],
    metrics: {
      safeToSpend: 0,
      dailyAllowance: 0,
      daysRemaining: 0,
      totalIncome: 0,
      totalExpense: 0,
      totalCcExpense: 0,
      salaryReceivedThisCycle: false,
    },
    wallets: [],
    categories: [],
    transactions: [],
    dailyTotals: [],
    settings: {
      grossSalary: 0,
      netSalary: 0,
      payrollDeduction: 0,
      defaultSalaryWalletId: null,
      gajianStartDay: 25,
      cardCutoffDay: 20,
      statementDay: 21,
      cardPaymentDay: 10,
      cardLimit: 10_000_000,
    },
  } as unknown as DashboardDto;

  const renderTabContent = () => {
    if (tab === "debts") {
      if (debtsQuery.isPending) {
        return (
          <StateView
            kind="loading"
            title="Memuat data kartu & utang..."
            description="Mengambil tagihan siklus CC dan jadwal cicilan."
          />
        );
      }
      if (debtsQuery.error || !debtsQuery.data) {
        return (
          <StateView
            kind="error"
            title="Gagal memuat data kartu & utang"
            description={
              debtsQuery.error instanceof Error
                ? debtsQuery.error.message
                : "Terjadi kendala saat mengambil data utang."
            }
            actionLabel="Coba Lagi"
            onAction={() => debtsQuery.refetch()}
          />
        );
      }
      return (
        <Suspense fallback={tabSuspenseFallback}>
          <DebtsPage
            data={debtsQuery.data}
            onOpenAddDebt={openAddDebt}
            onPayInstallment={openPayInstallment}
            onPayCcCycle={openPayCcCycle}
            onOpenSplitPay={(target) => setSplitPayTarget(target)}
            onToast={showToast}
          />
        </Suspense>
      );
    }

    if (tab === "wallets") {
      return (
        <Suspense fallback={tabSuspenseFallback}>
          <WalletsPage onToast={showToast} onOpenQuickAdd={openQuickAdd} />
        </Suspense>
      );
    }

    if (tab === "budget") {
      return (
        <Suspense fallback={tabSuspenseFallback}>
          <BudgetPage period={period} onPeriodChange={handlePeriodChange} onToast={showToast} />
        </Suspense>
      );
    }

    if (tab === "goals") {
      return (
        <Suspense fallback={tabSuspenseFallback}>
          <GoalsPage onToast={showToast} />
        </Suspense>
      );
    }

    if (tab === "assets") {
      return (
        <Suspense fallback={tabSuspenseFallback}>
          <AssetsPage onToast={showToast} />
        </Suspense>
      );
    }

    if (tab === "settings") {
      return (
        <Suspense fallback={tabSuspenseFallback}>
          {dashboardQuery.error && (
            <div className="mb-4">
              <Banner
                status="error"
                title="Data keuangan terkini gagal dimuat"
                description="Menu keamanan, tema, dan ekspor tetap dapat digunakan."
                collapsible={false}
                endContent={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => dashboardQuery.refetch()}
                  >
                    Coba Lagi
                  </Button>
                }
              />
            </div>
          )}
          <SettingsPage
            data={dashboardQuery.data ?? fallbackDashboardData}
            theme={theme}
            pinConfigured={pinConfigured}
            onThemeChange={setTheme}
            onReconcileWallet={(w) => setReconcileWallet(w)}
            onAuthChanged={() => queryClient.invalidateQueries({ queryKey: ["auth-status"] })}
            onDataRestored={() => {
              syncedCyclesRef.current.clear();
              prevCycleSettingsRef.current = null;
              setTxFilters(INITIAL_TRANSACTION_FILTERS);
              const s = dashboardQuery.data?.settings;
              setPeriod(
                currentPeriodForCycle(cycle, s?.gajianStartDay ?? 25, s?.cardCutoffDay ?? 20),
              );
            }}
            onToast={showToast}
          />
        </Suspense>
      );
    }

    if (dashboardQuery.isPending) {
      return (
        <StateView
          kind="loading"
          title="Memuat catatan keuangan..."
          description="Menghitung saldo dompet, tagihan CC, dan jadwal cicilan."
        />
      );
    }

    if (dashboardQuery.error || !dashboardQuery.data) {
      return (
        <StateView
          kind="error"
          title="Gagal memuat data keuangan"
          description={
            dashboardQuery.error instanceof Error
              ? dashboardQuery.error.message
              : "Terjadi kendala saat mengambil data dari server."
          }
          actionLabel="Coba Lagi"
          onAction={() => dashboardQuery.refetch()}
        />
      );
    }

    if (tab === "overview") {
      return (
        <OverviewPage
          data={dashboardQuery.data}
          debts={debtsQuery.data}
          cycle={cycle}
          period={period}
          onCycleChange={handleCycleChange}
          onPeriodChange={handlePeriodChange}
          onPayInstallment={openPayInstallment}
          onPayCcCycle={openPayCcCycle}
          onOpenTransactions={() => setTab("transactions")}
          onOpenDebts={() => setTab("debts")}
          onOpenReconcile={() => setTab("wallets")}
          onOpenReceiveSalary={() => setReceiveSalaryOpen(true)}
          onOpenBudget={() => setTab("budget")}
          onOpenGoals={() => setTab("goals")}
          onOpenAssets={() => setTab("assets")}
          onReconcileWallet={(w) => setReconcileWallet(w)}
          onToast={showToast}
        />
      );
    }

    return (
      <Suspense fallback={tabSuspenseFallback}>
        <TransactionsPage
          data={dashboardQuery.data}
          period={period}
          filters={txFilters}
          onFiltersChange={setTxFilters}
          onPeriodChange={handlePeriodChange}
          onEditTransaction={(tx) => {
            setQuickAddInitialWalletId(null);
            setEditingTx(tx);
            setQuickAddOpen(true);
          }}
          onSplitPay={(tx) =>
            setSplitPayTarget({
              id: tx.id,
              merchant: tx.merchant,
              amount: tx.amount,
              transactionDate: tx.transactionDate,
            })
          }
          onAddTransaction={() => openQuickAdd("expense")}
          onOpenBudget={() => setTab("budget")}
          onToast={showToast}
        />
      </Suspense>
    );
  };

  const navIconClass = sideNavCollapsed ? "w-5 h-5 shrink-0" : "w-4 h-4";

  const primaryNavItems: Array<{ id: TabId; label: string; icon: ReactNode }> = [
    { id: "overview", label: "Ringkasan", icon: <OverviewIcon className={navIconClass} /> },
    { id: "wallets", label: "Dompet", icon: <WalletIcon className={navIconClass} /> },
    {
      id: "transactions",
      label: "Transaksi",
      icon: <TransactionsIcon className={navIconClass} />,
    },
  ];

  const planningNavItems: Array<{ id: TabId; label: string; icon: ReactNode }> = [
    { id: "budget", label: "Anggaran", icon: <BudgetIcon className={navIconClass} /> },
    { id: "goals", label: "Target & Goals", icon: <GoalsIcon className={navIconClass} /> },
  ];

  const portfolioNavItems: Array<{ id: TabId; label: string; icon: ReactNode }> = [
    {
      id: "assets",
      label: "Aset & Net Worth",
      icon: <AssetIcon className={navIconClass} />,
    },
    { id: "debts", label: "Kartu & Utang", icon: <CardDebtIcon className={navIconClass} /> },
  ];

  const brandMark = (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="h-7 w-7 shrink-0 text-[var(--color-accent)]"
    >
      <rect
        x="11"
        y="3"
        width="12"
        height="5.5"
        rx="2.75"
        transform="rotate(-40 11 3)"
        fill="currentColor"
      />
      <rect
        x="3.5"
        y="17.5"
        width="10.5"
        height="5.5"
        rx="2.75"
        transform="rotate(-40 3.5 17.5)"
        fill="currentColor"
      />
      <rect
        x="12"
        y="17.5"
        width="12.5"
        height="5.5"
        rx="2.75"
        transform="rotate(-40 12 17.5)"
        fill="currentColor"
      />
    </svg>
  );

  const sideNav = (
    <SideNav
      aria-label="Navigasi utama"
      className={sideNavCollapsed ? "ft-side-nav-collapsed" : undefined}
      collapsible={{
        isCollapsed: sideNavCollapsed,
        onCollapsedChange: setSideNavCollapsed,
        hasButton: false,
      }}
      header={
        <SideNavHeading
          icon={brandMark}
          heading="UANG"
          subheading="Financial Tracker"
        />
      }
    >
      <SideNavSection title="Utama">
        {primaryNavItems.map((item) => (
          <SideNavItem
            key={item.id}
            label={item.label}
            icon={item.icon}
            isSelected={tab === item.id}
            onClick={() => setTab(item.id)}
          />
        ))}
      </SideNavSection>

      <SideNavSection title="Perencanaan">
        {planningNavItems.map((item) => (
          <SideNavItem
            key={item.id}
            label={item.label}
            icon={item.icon}
            isSelected={tab === item.id}
            onClick={() => setTab(item.id)}
          />
        ))}
      </SideNavSection>

      <SideNavSection title="Portofolio & Utang">
        {portfolioNavItems.map((item) => (
          <SideNavItem
            key={item.id}
            label={item.label}
            icon={item.icon}
            isSelected={tab === item.id}
            onClick={() => setTab(item.id)}
          />
        ))}
      </SideNavSection>

      <SideNavSection title="Sistem">
        <SideNavItem
          label="Pengaturan"
          icon={<SettingsIcon className={navIconClass} />}
          isSelected={tab === "settings"}
          onClick={() => setTab("settings")}
          endContent={!pinConfigured ? <Badge tone="highlight">PIN</Badge> : undefined}
        />
      </SideNavSection>
    </SideNav>
  );

  return renderWithTheme(
    <>
      <AppShell
        variant="wash"
        height="fill"
        contentPadding={0}
        sideNav={sideNav}
        mobileNav={false}
      >
        {/* Compact Mobile Top Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--bento-canvas,var(--color-background-card))] px-4 py-2.5 md:hidden">
          <div className="flex items-center gap-2">
            {brandMark}
            <span className="text-base font-extrabold tracking-tight text-[var(--color-text-primary)]">
              UANG
            </span>
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              label={isMasked ? "Tampilkan nominal" : "Sembunyikan nominal"}
              variant="ghost"
              size="md"
              icon={isMasked ? <EyeOffIcon className="w-5 h-5" /> : <EyeIcon className="w-5 h-5" />}
              onClick={togglePrivacy}
            />
            <IconButton
              label={themeLabel}
              variant="ghost"
              size="md"
              icon={isDarkActive ? <SunIcon className="w-5 h-5" /> : <MoonIcon className="w-5 h-5" />}
              onClick={() => setTheme(nextCycleTheme())}
            />
            {pinConfigured && (
              <IconButton
                label="Kunci aplikasi"
                variant="ghost"
                size="md"
                isDisabled={lockPending}
                icon={<LockIcon className="w-5 h-5" />}
                onClick={lockSession}
              />
            )}
          </div>
        </header>

        {/* Josjis-style Floating Rounded Canvas inside Obsidian/Alabaster Shell */}
        <div className="min-h-full bg-[var(--color-background-body)] md:p-3">
          <div className="min-h-[calc(100dvh-24px)] bg-[var(--bento-canvas,var(--color-background-card))] md:rounded-[var(--radius-page)] md:border md:border-[var(--color-border)]">
            <div className="mx-auto w-full max-w-[1440px] px-4 pt-4 safe-bottom-pad sm:px-8 sm:pt-6">
              {/* Desktop Top Utility Bar (Josjis-style collapse toggle left + pills right) */}
              <div className="mb-5 hidden items-center justify-between gap-3 md:flex">
                <button
                  type="button"
                  onClick={() => setSideNavCollapsed((v) => !v)}
                  aria-label={sideNavCollapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
                  title={sideNavCollapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-[9px] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-background-surface)] hover:text-[var(--color-text-primary)]"
                >
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    className="h-4.5 w-4.5"
                    aria-hidden="true"
                  >
                    <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
                    <line x1="7.5" y1="3.5" x2="7.5" y2="16.5" />
                  </svg>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openQuickAdd("expense")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-[var(--color-accent)] px-3.5 text-xs font-bold text-[var(--color-on-accent)] transition-opacity hover:opacity-90"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    <span>Catat Transaksi</span>
                    <kbd className="ml-0.5 rounded border border-current/25 px-1 py-0.5 font-mono text-[10px] leading-none opacity-80">
                      N
                    </kbd>
                  </button>

                  <button
                    type="button"
                    onClick={togglePrivacy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-emphasized)] hover:text-[var(--color-text-primary)]"
                  >
                    {isMasked ? (
                      <EyeOffIcon className="h-3.5 w-3.5" />
                    ) : (
                      <EyeIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{isMasked ? "Nominal Disembunyikan" : "Privasi"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTheme(nextCycleTheme())}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-emphasized)] hover:text-[var(--color-text-primary)]"
                  >
                    {isDarkActive ? (
                      <SunIcon className="h-3.5 w-3.5" />
                    ) : (
                      <MoonIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{isDarkActive ? "Gelap" : "Terang"}</span>
                  </button>

                  {pinConfigured ? (
                    <button
                      type="button"
                      disabled={lockPending}
                      onClick={lockSession}
                      title="Kunci sesi sekarang"
                      className="inline-flex h-9 items-center gap-2 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-emphasized)] disabled:opacity-50"
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full bg-[var(--color-accent)]"
                      />
                      <span>Kunci Sesi</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTab("settings")}
                      className="inline-flex h-9 items-center gap-2 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-emphasized)]"
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full bg-[var(--color-warning)]"
                      />
                      <span>PIN Nonaktif</span>
                    </button>
                  )}
                </div>
              </div>

              {!pinConfigured && !pinBannerDismissed && tab === "overview" && (
                <div className="mb-4">
                  <Banner
                    status="warning"
                    title="PIN keamanan belum aktif"
                    description="Aktifkan PIN jika aplikasi diakses dari jaringan publik."
                    collapsible={false}
                    isDismissable
                    dismissLabel="Tutup pengingat PIN"
                    onDismiss={() => {
                      setPinBannerDismissed(true);
                      try {
                        localStorage.setItem("ft-pin-banner-dismissed", "true");
                      } catch {
                        // Ignore storage errors
                      }
                    }}
                    endContent={
                      <Button variant="secondary" size="sm" onClick={() => setTab("settings")}>
                        Atur PIN
                      </Button>
                    }
                  />
                </div>
              )}

              <ErrorBoundary key={tab}>{renderTabContent()}</ErrorBoundary>
            </div>
          </div>
        </div>
      </AppShell>

      {/* Mobile Bottom Navigation Bar + Center Quick-Add FAB */}
      <nav
        aria-label="Navigasi bawah"
        style={{ boxShadow: "var(--elevation-float)" }}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--color-border)] bg-[var(--bento-canvas,var(--color-background-card))] px-2 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("overview")}
            aria-current={tab === "overview" ? "page" : undefined}
            className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[11px] font-semibold transition-colors ${
              tab === "overview"
                ? "bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-accent)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <OverviewIcon className="w-5 h-5" />
            <span>Home</span>
          </button>

          <button
            type="button"
            onClick={() => setTab("transactions")}
            aria-current={tab === "transactions" ? "page" : undefined}
            className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[11px] font-semibold transition-colors ${
              tab === "transactions"
                ? "bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-accent)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <TransactionsIcon className="w-5 h-5" />
            <span>Transaksi</span>
          </button>

          <div className="flex justify-center">
            <IconButton
              label="Catat transaksi baru"
              variant="primary"
              size="lg"
              elevation="med"
              icon={<PlusIcon className="w-5 h-5" />}
              onClick={() => openQuickAdd("expense")}
            />
          </div>

          <button
            type="button"
            onClick={() => setTab("wallets")}
            aria-current={tab === "wallets" ? "page" : undefined}
            className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[11px] font-semibold transition-colors ${
              tab === "wallets"
                ? "bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-accent)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <WalletIcon className="w-5 h-5" />
            <span>Dompet</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label={
              !pinConfigured
                ? "Buka menu fitur lainnya (PIN belum aktif)"
                : "Buka menu fitur lainnya"
            }
            aria-expanded={mobileMenuOpen}
            className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[11px] font-semibold transition-colors ${
              ["budget", "goals", "assets", "debts", "settings"].includes(tab)
                ? "bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-accent)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <MenuIcon className="w-5 h-5" />
            <span>Menu</span>
            {!pinConfigured && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-3 h-2 w-2 rounded-full bg-[var(--color-warning)] ring-2 ring-[var(--color-background-card)]"
              />
            )}
          </button>
        </div>
      </nav>

      {/* Mobile Menu Sheet */}
      <ModalSheet
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="Menu & Fitur"
        subtitle="Pilih fitur perencanaan, portofolio, dan konfigurasi aplikasi."
      >
        <div className="space-y-4 py-1">
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Perencanaan Keuangan
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {planningNavItems.map((item) => {
                const isSelected = tab === item.id;
                const desc =
                  item.id === "budget" ? "Pagu Anggaran Bulanan" : "Dana Darurat & Target";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex h-full min-h-[76px] items-center gap-2.5 rounded-[12px] border p-3 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-primary)]"
                        : "border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-primary)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--color-text-primary)]">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{item.label}</div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">{desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Portofolio & Kewajiban
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {portfolioNavItems.map((item) => {
                const isSelected = tab === item.id;
                const desc = item.id === "assets" ? "Kekayaan Bersih" : "Multi-CC & Cicilan";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex h-full min-h-[76px] items-center gap-2.5 rounded-[12px] border p-3 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-primary)]"
                        : "border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-primary)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--color-text-primary)]">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{item.label}</div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">{desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Sistem
            </h3>
            <button
              type="button"
              onClick={() => {
                setTab("settings");
                setMobileMenuOpen(false);
              }}
              className={`flex h-full min-h-[76px] w-full items-center gap-3 rounded-[12px] border p-3 text-left transition-colors ${
                tab === "settings"
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-muted)] font-bold text-[var(--color-text-primary)]"
                  : "border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-primary)] hover:bg-[var(--surface)]"
              }`}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--color-text-primary)]">
                <SettingsIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">Pengaturan Aplikasi</span>
                  {!pinConfigured && <Badge tone="highlight">PIN nonaktif</Badge>}
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  Keamanan PIN, tagihan rutin, siklus gajian, cadangan data
                </div>
              </div>
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Modals */}
      {dashboardQuery.data && (
        <QuickAddSheet
          open={quickAddOpen}
          onClose={() => {
            setQuickAddOpen(false);
            setEditingTx(null);
            setQuickAddInitialWalletId(null);
          }}
          wallets={dashboardQuery.data.wallets}
          categories={dashboardQuery.data.categories}
          debts={debtsQuery.data}
          initialMode={quickAddMode}
          initialWalletId={quickAddInitialWalletId}
          editingTx={editingTx}
          preselectedInstallmentIds={preselectedInstIds}
          preselectedCcCycleKey={preselectedCcCycle}
          preselectedCcWalletId={preselectedCcWalletId}
          onSuccessMessage={showToast}
          onRequestSplitPay={(tx) =>
            setSplitPayTarget({
              id: tx.id,
              merchant: tx.merchant,
              amount: tx.amount,
              transactionDate: tx.transactionDate,
            })
          }
        />
      )}

      <SplitPayModal
        target={splitPayTarget}
        onClose={() => setSplitPayTarget(null)}
        onSuccess={showToast}
      />

      <AddDebtModal
        open={addDebtOpen}
        onClose={() => setAddDebtOpen(false)}
        onSuccess={showToast}
        initialDirection={addDebtDefaults.direction}
        initialKind={addDebtDefaults.kind}
      />

      {dashboardQuery.data && (
        <ReceiveSalaryModal
          open={receiveSalaryOpen}
          period={period}
          data={dashboardQuery.data}
          onClose={() => setReceiveSalaryOpen(false)}
          onSuccess={showToast}
        />
      )}

      <ReconcileModal
        wallet={reconcileWallet}
        onClose={() => setReconcileWallet(null)}
        onSuccess={showToast}
      />

      <OnboardingModal
        open={onboardingOpen}
        settings={dashboardQuery.data?.settings}
        existingWallets={dashboardQuery.data?.wallets}
        onClose={() => setOnboardingOpen(false)}
        onComplete={() => {
          setOnboardingOpen(false);
          showToast("Pengaturan awal berhasil disimpan! Selamat mencatat.");
        }}
      />

      <Toast message={toast} />
    </>,
  );
}
