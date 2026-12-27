import { useState } from "react";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { BudgetIcon, ClockIcon, DownloadIcon, LockIcon } from "../components/Icons";
import type { DashboardDto, WalletDto } from "../lib/api";
import { AuditLogsTab } from "./settings/AuditLogsTab";
import { CycleBudgetTab } from "./settings/CycleBudgetTab";
import { DataBackupTab } from "./settings/DataBackupTab";
import { ProfileSecurityTab, type ThemePref } from "./settings/ProfileSecurityTab";

export type { ThemePref };
export type SettingsTabId = "security" | "cycle" | "backup" | "audit";

export function SettingsPage({
  data,
  theme,
  pinConfigured,
  onThemeChange,
  onReconcileWallet: _onReconcileWallet,
  onOpenWallets: _onOpenWallets,
  onAuthChanged,
  onDataRestored,
  onToast,
}: {
  data: DashboardDto;
  theme: ThemePref;
  pinConfigured: boolean;
  onThemeChange: (next: ThemePref) => void;
  onReconcileWallet?: (wallet: WalletDto) => void;
  onOpenWallets?: () => void;
  onAuthChanged: () => void;
  onDataRestored?: () => void;
  onToast: (msg: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>("security");

  return (
    <div className="space-y-6 pb-8 lg:pb-0">
      <div>
        <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">Pengaturan Sistem</h1>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Kelola keamanan akun, siklus gaji, cadangan data, dan log aktivitas.
        </p>
      </div>

      <TabList
        value={activeTab}
        onChange={(next) => setActiveTab(next as SettingsTabId)}
        hasDivider
        edge="bleed"
      >
        <Tab value="security" label="Profil & Keamanan" icon={<LockIcon className="w-4 h-4" />} />
        <Tab value="cycle" label="Siklus & Gaji" icon={<BudgetIcon className="w-4 h-4" />} />
        <Tab value="backup" label="Cadangan & Data" icon={<DownloadIcon className="w-4 h-4" />} />
        <Tab value="audit" label="Log Aktivitas" icon={<ClockIcon className="w-4 h-4" />} />
      </TabList>

      <div>
        {activeTab === "security" && (
          <ProfileSecurityTab
            theme={theme}
            pinConfigured={pinConfigured}
            onThemeChange={onThemeChange}
            onAuthChanged={onAuthChanged}
            onToast={onToast}
          />
        )}

        {activeTab === "cycle" && <CycleBudgetTab data={data} onToast={onToast} />}

        {activeTab === "backup" && (
          <DataBackupTab data={data} onDataRestored={onDataRestored} onToast={onToast} />
        )}

        {activeTab === "audit" && <AuditLogsTab />}
      </div>
    </div>
  );
}
