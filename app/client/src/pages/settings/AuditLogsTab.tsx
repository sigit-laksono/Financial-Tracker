import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@astryxdesign/core/Card";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Badge, Button, StateView } from "../../components/UI";
import { api, type AuditLogDto } from "../../lib/api";
import { formatMonthTitle, formatRupiah, formatShortDate } from "../../lib/format";
import { usePrivacyMode } from "../../lib/usePrivacyMode";

const ENUM_VALUE_LABELS: Record<string, string> = {
  card_installment: "Cicilan CC",
  loan: "Pinjaman Tunai",
  payroll: "Potong Gaji",
  receivable: "Piutang",
  payable: "Utang",
  expense: "Pengeluaran",
  income: "Pemasukan",
  transfer: "Transfer",
  settlement: "Pembayaran Tagihan",
  debt_collection: "Penerimaan Piutang",
  loan_disbursement: "Pencairan Pinjaman",
  debt_disbursement: "Pemberian Pinjaman",
  adjustment: "Penyesuaian Saldo",
  credit_card: "Kartu Kredit",
  bank: "Rekening Bank",
  ewallet: "E-Wallet",
  cash: "Tunai",
  spending: "Kas Harian",
  savings: "Tabungan",
  all: "Semua Data",
  transactions: "Transaksi Saja",
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  transaction: "Transaksi",
  wallet: "Dompet",
  debt: "Utang & Cicilan",
  debt_account: "Utang & Cicilan",
  installment: "Jadwal Angsuran",
  settings: "Pengaturan",
  auth: "Keamanan",
  recurring: "Tagihan Rutin",
  recurring_rule: "Tagihan Rutin",
  salary: "Gaji",
  backup: "Cadangan",
};

const ACTION_LABELS: Record<string, string> = {
  import_backup: "Impor Cadangan Data",
  receive_salary: "Catat Gaji Masuk",
  update_debt_account: "Perbarui Akun Utang",
  delete_debt_account: "Hapus Akun Utang",
  early_payoff: "Pelunasan Dipercepat",
  unsettle: "Batalkan Pelunasan",
  update_settings: "Perbarui Pengaturan",
  reset_all_database: "Reset Total Database",
  reset_database: "Reset Transaksi Database",
  create_transaction: "Tambah Transaksi",
  create: "Tambah Data",
  update: "Perbarui Data",
  delete: "Hapus Data",
  reconcile: "Cocokkan Saldo",
  change_pin: "Ubah PIN Keamanan",
};

const FIELD_LABELS: Record<string, string> = {
  exportedAt: "Waktu Ekspor",
  importedAt: "Waktu Impor",
  createdAt: "Waktu Dibuat",
  updatedAt: "Waktu Diperbarui",
  period: "Periode",
  lastPaidPeriod: "Periode Terakhir Dibayar",
  firstPeriod: "Periode Awal",
  ccCycleKey: "Siklus Kartu Kredit",
  grossSalary: "Gaji Kotor",
  netSalary: "Gaji Bersih",
  payrollDeduction: "Potongan Kantor",
  totalPayrollDue: "Total Potongan Angsuran",
  amount: "Nominal",
  balance: "Saldo",
  actualBalance: "Saldo Riil",
  openingBalance: "Saldo Awal",
  previousBalance: "Saldo Sebelumnya",
  newBalance: "Saldo Baru",
  delta: "Selisih",
  creditLimit: "Limit Kartu",
  cardLimit: "Limit Kartu",
  limitAmount: "Limit Anggaran",
  payoffAmount: "Nominal Pelunasan",
  plannedAmount: "Nominal Rencana",
  principalAmount: "Pokok Pinjaman",
  interestAmount: "Bunga",
  initialBalance: "Saldo Awal Utang",
  adminFee: "Biaya Admin",
  merchant: "Merchant / Deskripsi",
  category: "Kategori",
  name: "Nama",
  lender: "Pemberi Pinjaman",
  walletId: "ID Dompet",
  defaultSalaryWalletId: "ID Dompet Gaji",
  gajianStartDay: "Tanggal Gajian",
  cardCutoffDay: "Tanggal Tutup Buku",
  statementDay: "Tanggal Cetak Tagihan",
  cardPaymentDay: "Tanggal Jatuh Tempo",
  dueDay: "Tanggal Jatuh Tempo",
  transactionDate: "Tanggal Transaksi",
  dueDate: "Tanggal Jatuh Tempo",
  paymentDate: "Tanggal Bayar",
  firstDueDate: "Jatuh Tempo Pertama",
  isActive: "Status Aktif",
  pinConfigured: "PIN Aktif",
  mode: "Mode",
  type: "Tipe",
  kind: "Jenis",
  paymentMethod: "Metode Pembayaran",
  paidInstallmentsCount: "Angsuran Terbayar",
  settledCount: "Cicilan Dilunasi",
  counts: "Ringkasan Data",
  wallets: "Dompet",
  categories: "Kategori",
  accounts: "Akun Utang",
  installments: "Jadwal Cicilan",
  transactions: "Transaksi",
  budgets: "Anggaran",
  goals: "Target",
  assets: "Aset",
};

const AMOUNT_KEYS = new Set([
  "grossSalary",
  "netSalary",
  "payrollDeduction",
  "totalPayrollDue",
  "amount",
  "balance",
  "actualBalance",
  "openingBalance",
  "previousBalance",
  "newBalance",
  "delta",
  "creditLimit",
  "cardLimit",
  "limitAmount",
  "payoffAmount",
  "plannedAmount",
  "principalAmount",
  "interestAmount",
  "initialBalance",
  "adminFee",
]);

const TIMESTAMP_KEYS = new Set(["exportedAt", "importedAt", "createdAt", "updatedAt"]);
const PERIOD_KEYS = new Set(["period", "lastPaidPeriod", "firstPeriod", "ccCycleKey"]);
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const PERIOD_REGEX = /^\d{4}-\d{2}$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function humanizeFallback(raw: string): string {
  return raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function translateEntityType(entityType: string): string {
  return ENTITY_TYPE_LABELS[entityType] ?? humanizeFallback(entityType);
}

export function translateAuditAction(action: string): string {
  return ACTION_LABELS[action] ?? humanizeFallback(action);
}

function formatJakartaDateTime(input: number | string): string {
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return String(input);
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(date);
  return `${datePart} ${timePart} WIB`;
}

export interface FormattedAuditEntry {
  key: string;
  label: string;
  value: string;
}

function formatScalarValue(key: string, val: unknown, isMasked = false): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "Ya" : "Tidak";
  if (typeof val === "number") {
    if (AMOUNT_KEYS.has(key) || /amount|balance|salary|limit|fee|delta|nominal/i.test(key)) {
      return formatRupiah(val, isMasked);
    }
    return val.toLocaleString("id-ID");
  }
  if (typeof val === "string") {
    if (ENUM_VALUE_LABELS[val]) {
      return ENUM_VALUE_LABELS[val];
    }
    if ((TIMESTAMP_KEYS.has(key) && !Number.isNaN(Date.parse(val))) || ISO_UTC_REGEX.test(val)) {
      return formatJakartaDateTime(val);
    }
    if ((PERIOD_KEYS.has(key) && PERIOD_REGEX.test(val)) || PERIOD_REGEX.test(val)) {
      return formatMonthTitle(val);
    }
    if (DATE_ONLY_REGEX.test(val)) {
      return formatShortDate(val);
    }
    return val || "—";
  }
  if (Array.isArray(val)) {
    return `${val.length} item`;
  }
  if (typeof val === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "—";
    return entries
      .map(
        ([k, v]) =>
          `${FIELD_LABELS[k] ?? humanizeFallback(k)}: ${formatScalarValue(k, v, isMasked)}`,
      )
      .join(" · ");
  }
  return String(val);
}

export function formatAuditPayload(
  jsonStr: string | null,
  isMasked = false,
): {
  entries: FormattedAuditEntry[];
  rawPretty: string;
} {
  if (!jsonStr) {
    return { entries: [], rawPretty: "" };
  }
  try {
    const parsed = JSON.parse(jsonStr) as unknown;
    const rawPretty = JSON.stringify(parsed, null, 2);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        entries: [
          {
            key: "value",
            label: "Nilai",
            value: formatScalarValue("value", parsed, isMasked),
          },
        ],
        rawPretty,
      };
    }

    const entries: FormattedAuditEntry[] = [];
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value).length <= 12
      ) {
        for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
          entries.push({
            key: `${key}.${subKey}`,
            label: `${FIELD_LABELS[key] ?? humanizeFallback(key)} · ${FIELD_LABELS[subKey] ?? humanizeFallback(subKey)}`,
            value: formatScalarValue(subKey, subVal, isMasked),
          });
        }
      } else {
        entries.push({
          key,
          label: FIELD_LABELS[key] ?? humanizeFallback(key),
          value: formatScalarValue(key, value, isMasked),
        });
      }
    }
    return { entries, rawPretty };
  } catch {
    return {
      entries: [{ key: "raw", label: "Catatan", value: jsonStr }],
      rawPretty: jsonStr,
    };
  }
}

function PayloadDetailPanel({
  log,
  isMasked,
  showRaw,
  onToggleRaw,
}: {
  log: AuditLogDto;
  isMasked: boolean;
  showRaw: boolean;
  onToggleRaw: () => void;
}) {
  const afterFormatted = useMemo(
    () => formatAuditPayload(log.afterJson, isMasked),
    [log.afterJson, isMasked],
  );
  const beforeFormatted = useMemo(
    () => formatAuditPayload(log.beforeJson, isMasked),
    [log.beforeJson, isMasked],
  );
  const hasPayload = Boolean(log.afterJson || log.beforeJson);

  const { changedDiffs, unchangedEntries } = useMemo(() => {
    if (beforeFormatted.entries.length === 0 || afterFormatted.entries.length === 0) {
      return {
        changedDiffs: [] as Array<{ key: string; label: string; before: string; after: string }>,
        unchangedEntries: [] as FormattedAuditEntry[],
      };
    }
    const beforeMap = new Map(beforeFormatted.entries.map((e) => [e.key, e]));
    const afterMap = new Map(afterFormatted.entries.map((e) => [e.key, e]));
    const allKeys = [...new Set([...beforeMap.keys(), ...afterMap.keys()])];
    const diffs: Array<{ key: string; label: string; before: string; after: string }> = [];
    const same: FormattedAuditEntry[] = [];

    for (const key of allKeys) {
      const b = beforeMap.get(key);
      const a = afterMap.get(key);
      const label = a?.label ?? b?.label ?? key;
      const beforeVal = b?.value ?? "—";
      const afterVal = a?.value ?? "—";
      if (beforeVal !== afterVal) {
        diffs.push({ key, label, before: beforeVal, after: afterVal });
      } else if (a) {
        same.push(a);
      }
    }
    return { changedDiffs: diffs, unchangedEntries: same };
  }, [beforeFormatted.entries, afterFormatted.entries]);

  const hasDiffComparison =
    beforeFormatted.entries.length > 0 && afterFormatted.entries.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-[var(--foreground)]">
              {translateAuditAction(log.action)}
            </h3>
            <Badge tone="neutral">{translateEntityType(log.entityType)}</Badge>
            {log.entityId !== null && (
              <span className="font-mono text-xs text-[var(--muted-foreground)]">
                #{log.entityId}
              </span>
            )}
          </div>
          <p className="font-mono text-xs text-[var(--muted-foreground)]">
            {formatJakartaDateTime(log.createdAt)}
          </p>
        </div>

        {hasPayload && (
          <Button variant="secondary" size="sm" onClick={onToggleRaw}>
            {showRaw ? "Sembunyikan JSON" : "Lihat JSON"}
          </Button>
        )}
      </div>

      {!hasPayload ? (
        <p className="text-xs text-[var(--muted-foreground)]">
          Tidak ada detail perubahan tambahan pada catatan aktivitas ini.
        </p>
      ) : (
        <div className="space-y-4">
          {hasDiffComparison ? (
            <>
              <div className="space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-accent)]">
                  Perubahan Terdeteksi ({changedDiffs.length})
                </p>
                {changedDiffs.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Tidak ada nilai kolom yang berubah.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {changedDiffs.map((diff) => (
                      <div
                        key={diff.key}
                        className="rounded-[10px] border border-[var(--color-accent)]/35 bg-[var(--card)] px-3.5 py-2.5"
                      >
                        <span className="block text-[11px] font-bold text-[var(--muted-foreground)]">
                          {diff.label}
                        </span>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
                          <span className="rounded-[6px] bg-[var(--surface)] px-2 py-0.5 text-[var(--muted-foreground)] line-through">
                            {diff.before}
                          </span>
                          <span aria-hidden="true" className="text-[var(--color-text-accent)]">
                            →
                          </span>
                          <span className="rounded-[6px] bg-[var(--color-accent-muted)] px-2 py-0.5 font-bold text-[var(--foreground)]">
                            {diff.after}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {unchangedEntries.length > 0 && (
                <details className="rounded-[10px] border border-[var(--border)] bg-[var(--card)]/70 p-3">
                  <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                    Lihat {unchangedEntries.length} kolom lain yang tidak berubah
                  </summary>
                  <dl className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {unchangedEntries.map((item) => (
                      <div
                        key={item.key}
                        className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-3 py-2"
                      >
                        <dt className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                          {item.label}
                        </dt>
                        <dd className="mt-0.5 break-words text-xs font-semibold tabular-nums text-[var(--foreground)]">
                          {item.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                Detail Aktivitas
              </p>
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(afterFormatted.entries.length > 0
                  ? afterFormatted.entries
                  : beforeFormatted.entries
                ).map((item) => (
                  <div
                    key={item.key}
                    className="rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2"
                  >
                    <dt className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                      {item.label}
                    </dt>
                    <dd className="mt-0.5 break-words text-xs font-semibold tabular-nums text-[var(--foreground)]">
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {showRaw && (
            <div className="space-y-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted-foreground)]">
                JSON Mentah
              </p>
              {isMasked ? (
                <p className="rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 text-xs text-[var(--muted-foreground)]">
                  JSON mentah disembunyikan saat Mode Privasi aktif agar nominal tetap aman.
                </p>
              ) : (
                <>
                  {beforeFormatted.rawPretty && (
                    <pre className="overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                      {`// beforeJson\n${beforeFormatted.rawPretty}`}
                    </pre>
                  )}
                  {afterFormatted.rawPretty && (
                    <pre className="overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 font-mono text-[11px] leading-relaxed text-[var(--foreground)]">
                      {afterFormatted.rawPretty}
                    </pre>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AuditLogsTab() {
  const { isMasked } = usePrivacyMode();
  const [offset, setOffset] = useState(0);
  const [selectedEntity, setSelectedEntity] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedLogId, setSelectedLogId] = useState<number | null>(null);
  const [expandedMobileId, setExpandedMobileId] = useState<number | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const limit = 25;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["audit-logs", offset, selectedEntity],
    queryFn: () =>
      api.getAuditLogs({
        limit,
        offset,
        entityType: selectedEntity || undefined,
      }),
  });

  const logs = data?.logs ?? [];
  const total = data?.total ?? 0;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((log) => {
      const actionLabel = translateAuditAction(log.action).toLowerCase();
      const entityLabel = translateEntityType(log.entityType).toLowerCase();
      return (
        actionLabel.includes(q) ||
        entityLabel.includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q) ||
        (log.entityId !== null && `#${log.entityId}`.includes(q)) ||
        (log.afterJson?.toLowerCase().includes(q) ?? false) ||
        (log.beforeJson?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [logs, searchQuery]);

  useEffect(() => {
    if (filteredLogs.length === 0) {
      setSelectedLogId(null);
      return;
    }
    if (!filteredLogs.some((item) => item.id === selectedLogId)) {
      setSelectedLogId(filteredLogs[0]!.id);
    }
  }, [filteredLogs, selectedLogId]);

  const activeLog = useMemo(
    () => filteredLogs.find((item) => item.id === selectedLogId) ?? filteredLogs[0] ?? null,
    [filteredLogs, selectedLogId],
  );

  return (
    <Card variant="default" padding={5}>
      <div className="space-y-5">
      <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-[var(--foreground)]">
            Log Audit & Riwayat Sistem
          </h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Pencatatan transparan untuk setiap perubahan data penting, mutasi akun, dan aksi
            keamanan (zona waktu WIB).
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="w-full sm:w-56">
            <TextInput
              type="search"
              label="Cari log aktivitas"
              isLabelHidden
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Cari aksi, entitas, atau detail..."
              hasClear
              width="100%"
            />
          </div>
          <div className="w-full sm:w-48">
            <Selector
              label="Filter entitas log audit"
              isLabelHidden
              value={selectedEntity}
              onChange={(val) => {
                setSelectedEntity(val ?? "");
                setOffset(0);
              }}
              width="100%"
              options={[
                { value: "", label: "Semua Entitas" },
                { value: "transaction", label: "Transaksi" },
                { value: "wallet", label: "Dompet" },
                { value: "debt_account", label: "Utang & Cicilan" },
                { value: "installment", label: "Jadwal Angsuran" },
                { value: "salary", label: "Gaji" },
                { value: "recurring_rule", label: "Tagihan Rutin" },
                { value: "settings", label: "Pengaturan" },
                { value: "auth", label: "Keamanan / PIN" },
              ]}
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <StateView
          kind="loading"
          title="Memuat log audit..."
          description="Mengambil riwayat mutasi dari database."
        />
      ) : error ? (
        <StateView
          kind="error"
          title="Gagal memuat log audit"
          description={error instanceof Error ? error.message : "Terjadi kesalahan."}
          actionLabel="Coba Lagi"
          onAction={() => refetch()}
        />
      ) : logs.length === 0 ? (
        <StateView
          kind="empty"
          title="Belum Ada Aktivitas Audit"
          description="Riwayat perubahan data penting akan tercatat secara otomatis di sini."
        />
      ) : filteredLogs.length === 0 ? (
        <div className="rounded-[12px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--muted-foreground)]">
          Tidak ada log yang cocok dengan pencarian &ldquo;{searchQuery}&rdquo; pada halaman ini.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Desktop Master-Detail Split View & Mobile Expandable List */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Master List */}
            <div className="lg:col-span-5 divide-y divide-[var(--border)] rounded-[12px] border border-[var(--border)] overflow-hidden bg-[var(--card)]">
              {filteredLogs.map((log: AuditLogDto) => {
                const isSelectedDesktop = activeLog?.id === log.id;
                const isExpandedMobile = expandedMobileId === log.id;
                const previewEntries = formatAuditPayload(
                  log.afterJson ?? log.beforeJson,
                  isMasked,
                ).entries;
                const summaryLine = previewEntries
                  .slice(0, 2)
                  .map((item) => `${item.label}: ${item.value}`)
                  .join(" · ");

                return (
                  <div key={log.id} className="bg-[var(--card)]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLogId(log.id);
                        setExpandedMobileId((prev) => (prev === log.id ? null : log.id));
                        setShowRawJson(false);
                      }}
                      className={`w-full text-left px-3.5 py-3 transition-colors space-y-1.5 ${
                        isSelectedDesktop
                          ? "lg:bg-[var(--surface)] lg:border-l-4 lg:border-l-[var(--primary)]"
                          : "hover:bg-[var(--surface)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-bold text-[var(--foreground)]">
                            {translateAuditAction(log.action)}
                          </span>
                          <Badge tone="neutral" className="text-[11px]">
                            {translateEntityType(log.entityType)}
                          </Badge>
                          {log.entityId !== null && (
                            <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                              #{log.entityId}
                            </span>
                          )}
                        </div>
                        <span className="lg:hidden text-[11px] font-semibold text-[var(--primary)] shrink-0">
                          {isExpandedMobile ? "Tutup ▲" : "Detail ▼"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                          {formatJakartaDateTime(log.createdAt)}
                        </span>
                      </div>

                      {summaryLine && (
                        <p className="text-[11px] text-[var(--muted-foreground)] line-clamp-1">
                          {summaryLine}
                        </p>
                      )}
                    </button>

                    {/* Mobile Expandable Row Detail */}
                    {isExpandedMobile && (
                      <div className="lg:hidden border-t border-[var(--border)] bg-[var(--surface)] p-3.5">
                        <PayloadDetailPanel
                          log={log}
                          isMasked={isMasked}
                          showRaw={showRawJson}
                          onToggleRaw={() => setShowRawJson((v) => !v)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Detail Panel */}
            <div className="hidden lg:block lg:col-span-7 lg:sticky lg:top-6 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-5">
              {activeLog ? (
                <PayloadDetailPanel
                  log={activeLog}
                  isMasked={isMasked}
                  showRaw={showRawJson}
                  onToggleRaw={() => setShowRawJson((v) => !v)}
                />
              ) : (
                <p className="text-xs text-[var(--muted-foreground)]">
                  Pilih salah satu baris log di sebelah kiri untuk melihat detail perubahan.
                </p>
              )}
            </div>
          </div>

          {/* Pagination Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <span className="text-xs text-[var(--muted-foreground)]">
              Halaman <strong className="text-[var(--foreground)]">{currentPage}</strong> dari{" "}
              <strong className="text-[var(--foreground)]">{totalPages}</strong> ({total} log)
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset((prev) => Math.max(0, prev - limit))}
              >
                Sebelumnya
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={offset + limit >= total}
                onClick={() => setOffset((prev) => prev + limit)}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </Card>
  );
}
