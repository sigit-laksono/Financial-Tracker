import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { backupSnapshotV2Schema } from "../../../../shared/src/schemas";
import { AlertIcon, CheckIcon, DownloadIcon, TrashIcon, UploadIcon } from "../../components/Icons";
import { Button, ModalSheet } from "../../components/UI";
import { api, ApiError, type BackupCountsDto, type DashboardDto } from "../../lib/api";
import { formatMonthTitle } from "../../lib/format";

interface ParsedBackupPreview {
  fileName: string;
  fileSizeBytes: number;
  exportedAt: string;
  counts: BackupCountsDto;
  rawPayload: unknown;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DataBackupTab({
  data,
  onDataRestored,
  onToast,
}: {
  data: DashboardDto;
  onDataRestored?: () => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [exportPeriod, setExportPeriod] = useState<string>("all");
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetMode, setResetMode] = useState<"all" | "transactions">("all");
  const [resetConfirmInput, setResetConfirmInput] = useState("");
  const [resetError, setResetError] = useState("");

  const [backupPreview, setBackupPreview] = useState<ParsedBackupPreview | null>(null);
  const [fileParseError, setFileParseError] = useState("");
  const [showImportModal, setShowImportModal] = useState(false);
  const [importConfirmInput, setImportConfirmInput] = useState("");
  const [importError, setImportError] = useState("");

  const csvUrl = `/api/export?format=csv&period=${encodeURIComponent(exportPeriod)}&cycle=${data.cycle}`;
  const jsonUrl = `/api/export?format=json&period=${encodeURIComponent(exportPeriod)}&cycle=${data.cycle}`;

  const clearSelectedFile = () => {
    setBackupPreview(null);
    setFileParseError("");
    setImportConfirmInput("");
    setImportError("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFileParseError("");
    setBackupPreview(null);
    setImportConfirmInput("");
    setImportError("");

    if (!file) return;

    try {
      const text = await file.text();
      const raw = JSON.parse(text) as Record<string, unknown>;

      if (!raw || typeof raw !== "object") {
        setFileParseError("File JSON tidak berisi objek cadangan yang valid.");
        return;
      }
      if (raw.version !== 2) {
        setFileParseError(
          "Format cadangan versi lama (v1) tidak lengkap. Silakan ekspor ulang file JSON terbaru dengan opsi Semua Periode.",
        );
        return;
      }
      if (raw.period !== "all") {
        setFileParseError(
          'File ini hanya berisi ekspor sebagian periode. Pilih file hasil "Semua Periode (Pencadangan Total)" agar data sinkron utuh.',
        );
        return;
      }

      const validated = backupSnapshotV2Schema.safeParse(raw);
      if (!validated.success) {
        const issue = validated.error.issues[0];
        const pathLabel = issue?.path?.length ? ` (${issue.path.join(".")})` : "";
        setFileParseError(
          `Struktur file cadangan tidak valid${pathLabel}: ${issue?.message ?? "format salah"}`,
        );
        return;
      }

      const snap = validated.data;
      setBackupPreview({
        fileName: file.name,
        fileSizeBytes: file.size,
        exportedAt: snap.exportedAt,
        counts: {
          wallets: snap.wallets.length,
          categories: snap.categories.length,
          accounts: snap.accounts.length,
          installments: snap.installments.length,
          transactions: snap.transactions.length,
          transactionSplits: snap.transactionSplits.length,
          settlementAllocations: snap.settlementAllocations.length,
          budgets: snap.budgets.length,
          goals: snap.goals.length,
          assets: snap.assets.length,
          walletRecurringFees: snap.walletRecurringFees.length,
          recurringRules: snap.recurringRules.length,
        },
        rawPayload: raw,
      });
    } catch {
      setFileParseError("Gagal membaca file. Pastikan file yang dipilih berformat JSON yang valid.");
    }
  };

  const importMutation = useMutation({
    mutationFn: () => {
      if (!backupPreview) throw new Error("Tidak ada file cadangan yang dipilih.");
      return api.importBackup(backupPreview.rawPayload, importConfirmInput.trim());
    },
    onSuccess: async (res) => {
      if (res.counts.wallets > 0) {
        localStorage.setItem("ft-onboarding-completed", "true");
      } else {
        localStorage.removeItem("ft-onboarding-completed");
      }
      localStorage.removeItem("ft-last-wallet-id");
      onDataRestored?.();
      await queryClient.invalidateQueries();
      setShowImportModal(false);
      clearSelectedFile();
      onToast(res.message ?? "Database berhasil dipulihkan dari cadangan JSON.");
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal mengimpor file cadangan.";
      setImportError(msg);
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => api.resetData(resetConfirmInput.trim(), resetMode),
    onSuccess: async (res) => {
      if (resetMode === "all") {
        localStorage.removeItem("ft-onboarding-completed");
        localStorage.removeItem("ft-last-wallet-id");
        localStorage.removeItem("ft-hide-onboarding-banner");
      }
      onDataRestored?.();
      await queryClient.invalidateQueries();
      setShowResetModal(false);
      setResetConfirmInput("");
      setResetError("");
      onToast(res.message ?? "Database berhasil direset.");
      if (resetMode === "all") {
        window.location.reload();
      }
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : "Gagal mereset database.";
      setResetError(msg);
    },
  });

  return (
    <div className="space-y-4">
      {/* Row 1: Export & Import Side by Side */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        {/* Export Section */}
        <Card variant="default" padding={5} className="h-full">
          <div className="flex h-full flex-col justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">
                Cadangan &amp; Ekspor Data
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
                Unduh arsip CSV untuk spreadsheet atau JSON Semua Periode untuk cadangan penuh.
              </p>
            </div>

            <div className="space-y-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4">
              <Selector
                label="Pilih Rentang Waktu Ekspor"
                value={exportPeriod}
                onChange={(val) => {
                  if (val) setExportPeriod(val);
                }}
                width="100%"
                options={[
                  { value: "all", label: "Semua Periode (Pencadangan Total)" },
                  ...data.availablePeriods.map((p) => ({
                    value: p,
                    label: `Siklus ${data.cycle === "cc" ? "CC" : "Gajian"} ${formatMonthTitle(p)}`,
                  })),
                ]}
              />

              <div className="grid grid-cols-2 gap-2.5">
                <a
                  href={csvUrl}
                  download
                  className="inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-[8px] border border-[var(--control-border)] bg-[var(--card)] px-3.5 text-xs font-bold text-[var(--foreground)] transition-colors hover:bg-[var(--surface)] sm:text-sm"
                >
                  <DownloadIcon className="h-4 w-4 shrink-0" />
                  <span>Unduh CSV</span>
                </a>
                <a
                  href={jsonUrl}
                  download
                  className="inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-[8px] border border-[var(--control-border)] bg-[var(--card)] px-3.5 text-xs font-bold text-[var(--foreground)] transition-colors hover:bg-[var(--surface)] sm:text-sm"
                >
                  <DownloadIcon className="h-4 w-4 shrink-0" />
                  <span>Unduh JSON</span>
                </a>
              </div>
            </div>
          </div>
        </Card>

        {/* Import / Restore Section */}
        <Card variant="default" padding={5} className="h-full">
          <div className="flex h-full flex-col justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[var(--foreground)]">
                Impor &amp; Pulihkan Snapshot (JSON)
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
                Pulihkan seluruh isi database dari cadangan JSON v2 Semua Periode (PIN &amp; log
                lokal tetap aman).
              </p>
            </div>

            <input
              ref={fileInputRef}
              id="backup-import-file"
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="sr-only"
            />

            {!backupPreview ? (
              <div className="flex flex-1 flex-col justify-between gap-4 rounded-[12px] border border-dashed border-[var(--control-border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-semibold text-[var(--foreground)]">
                    Pilih file <span className="font-mono text-xs">financial-tracker-all.json</span>
                  </p>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Ringkasan isi file akan diperiksa terlebih dahulu sebelum menimpa database.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full shrink-0 sm:w-auto"
                >
                  <UploadIcon className="h-4 w-4 text-[var(--primary)]" />
                  <span>Pilih File JSON</span>
                </Button>
              </div>
            ) : (
              <div className="space-y-4 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <CheckIcon className="h-4 w-4 shrink-0 text-[var(--primary)]" />
                      <p className="break-all text-sm font-bold text-[var(--foreground)]">
                        {backupPreview.fileName}
                      </p>
                    </div>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      {formatFileSize(backupPreview.fileSizeBytes)} · Diekspor{" "}
                      {new Date(backupPreview.exportedAt).toLocaleString("id-ID", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearSelectedFile}
                    className="text-xs font-semibold text-[var(--muted-foreground)] underline underline-offset-2 hover:text-[var(--foreground)]"
                  >
                    Ganti File
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { label: "Dompet", value: backupPreview.counts.wallets },
                    { label: "Transaksi", value: backupPreview.counts.transactions },
                    { label: "Kategori", value: backupPreview.counts.categories },
                    { label: "Utang/Cicilan", value: backupPreview.counts.accounts },
                    { label: "Jadwal", value: backupPreview.counts.installments },
                    { label: "Anggaran", value: backupPreview.counts.budgets },
                    { label: "Target", value: backupPreview.counts.goals },
                    { label: "Aset", value: backupPreview.counts.assets },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5"
                    >
                      <p className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                        {stat.label}
                      </p>
                      <p className="tabular-nums text-sm font-bold text-[var(--foreground)]">
                        {stat.value.toLocaleString("id-ID")}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
                  <Button variant="secondary" size="sm" onClick={clearSelectedFile}>
                    Batal
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setImportConfirmInput("");
                      setImportError("");
                      setShowImportModal(true);
                    }}
                  >
                    <UploadIcon className="h-3.5 w-3.5" />
                    <span>Pulihkan Data</span>
                  </Button>
                </div>
              </div>
            )}

            {fileParseError && (
              <Banner status="error" title={fileParseError} collapsible={false} />
            )}
          </div>
        </Card>
      </div>

      {/* Row 2: Danger Zone: Reset Database */}
      <div className="space-y-4 rounded-[var(--radius-container)] border border-[var(--color-border-error)]/40 bg-[var(--card)] p-5">
        <div className="flex items-center gap-2 text-[var(--destructive)]">
          <AlertIcon className="h-5 w-5" />
          <h3 className="text-base font-bold">Zona Bahaya: Reset Database</h3>
        </div>
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          Pilih tingkat reset sesuai kebutuhan. Tindakan ini bersifat permanen dan tidak bisa
          dibatalkan.
        </p>

        <div className="grid grid-cols-1 gap-3.5 pt-1 md:grid-cols-2">
          {/* Opsi 1: Reset Transaksi Saja */}
          <div className="flex flex-col justify-between space-y-3.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-[var(--foreground)]">
                Reset Mutasi Transaksi Saja
              </h4>
              <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                Menghapus seluruh catatan pengeluaran, pemasukan, dan transfer. Konfigurasi dompet,
                kartu kredit, dan kategori tetap dipertahankan.
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setResetMode("transactions");
                setResetConfirmInput("");
                setResetError("");
                setShowResetModal(true);
              }}
              className="gap-2 text-xs font-bold text-[var(--destructive)] hover:border-[var(--destructive)]"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Reset Transaksi Saja</span>
            </Button>
          </div>

          {/* Opsi 2: Reset Total / Mulai dari Nol */}
          <div className="flex flex-col justify-between space-y-3.5 rounded-[12px] border border-[var(--color-border-error)]/40 bg-[var(--color-error-muted)]/30 p-4">
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-[var(--destructive)]">
                Reset Total (Mulai Dari Nol)
              </h4>
              <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                Menghapus seluruh transaksi, dompet, kartu kredit, utang/cicilan, target, dan aset.
                Aplikasi kembali bersih dan membuka Onboarding dari awal.
              </p>
            </div>
            <Button
              variant="danger"
              onClick={() => {
                setResetMode("all");
                setResetConfirmInput("");
                setResetError("");
                setShowResetModal(true);
              }}
              className="gap-2 text-xs font-bold"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Reset Total Dari Nol</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Import Confirmation Modal */}
      <ModalSheet
        open={showImportModal}
        onClose={() => {
          if (!importMutation.isPending) setShowImportModal(false);
        }}
        title="Konfirmasi Impor & Pulihkan Data"
        subtitle="Seluruh data keuangan di database saat ini akan diganti total agar identik dengan isi file cadangan."
        footer={
          <div className="flex justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={importMutation.isPending}
              onClick={() => setShowImportModal(false)}
            >
              Batal
            </Button>
            <Button
              variant="primary"
              disabled={importConfirmInput !== "IMPORT_CONFIRMED" || importMutation.isPending}
              onClick={() => importMutation.mutate()}
            >
              {importMutation.isPending ? "Memulihkan..." : "Pulihkan Sekarang"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[var(--color-border-warning)]/40 bg-[var(--color-warning-muted)]/50 p-4 text-xs text-[var(--color-on-warning-muted)] leading-relaxed">
            Pastikan Anda sudah memilih file cadangan yang benar ({backupPreview?.fileName}). Ketik{" "}
            <strong className="font-mono font-bold">IMPORT_CONFIRMED</strong> di bawah ini untuk
            melanjutkan pemulihan data:
          </div>

          <TextInput
            label="Ketik IMPORT_CONFIRMED"
            value={importConfirmInput}
            onChange={(val) => {
              setImportConfirmInput(val);
              setImportError("");
            }}
            placeholder="IMPORT_CONFIRMED"
            width="100%"
          />

          {importError && <Banner status="error" title={importError} collapsible={false} />}
        </div>
      </ModalSheet>

      {/* Reset Confirmation Modal */}
      <ModalSheet
        open={showResetModal}
        onClose={() => setShowResetModal(false)}
        title={
          resetMode === "all"
            ? "Konfirmasi Reset Total (Mulai Dari Nol)"
            : "Konfirmasi Reset Seluruh Transaksi"
        }
        subtitle={
          resetMode === "all"
            ? "Semua data dompet, kartu kredit, utang, celengan, aset, dan mutasi akan dihapus permanen."
            : "Semua riwayat mutasi pengeluaran, pemasukan, dan transfer akan dihapus permanen."
        }
        footer={
          <div className="flex justify-end gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setShowResetModal(false)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={
                resetConfirmInput !== (resetMode === "all" ? "RESET_ALL_CONFIRMED" : "RESET_CONFIRMED") ||
                resetMutation.isPending
              }
              onClick={() => resetMutation.mutate()}
            >
              {resetMutation.isPending
                ? "Mereset..."
                : resetMode === "all"
                  ? "Reset Total & Bersihkan"
                  : "Hapus Transaksi"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[var(--color-border-error)]/40 bg-[var(--color-error-muted)]/40 p-4 text-xs text-[var(--destructive)] leading-relaxed">
            {resetMode === "all" ? (
              <>
                Ketik teks konfirmasi <strong className="font-mono font-bold">RESET_ALL_CONFIRMED</strong>{" "}
                di bawah ini untuk menghapus seluruh data dan memulai ulang dari onboarding:
              </>
            ) : (
              <>
                Ketik teks konfirmasi <strong className="font-mono font-bold">RESET_CONFIRMED</strong>{" "}
                di bawah ini untuk menghapus mutasi transaksi:
              </>
            )}
          </div>

          <TextInput
            label={`Ketik ${resetMode === "all" ? "RESET_ALL_CONFIRMED" : "RESET_CONFIRMED"}`}
            value={resetConfirmInput}
            onChange={(val) => {
              setResetConfirmInput(val);
              setResetError("");
            }}
            placeholder={resetMode === "all" ? "RESET_ALL_CONFIRMED" : "RESET_CONFIRMED"}
            width="100%"
          />

          {resetError && <Banner status="error" title={resetError} collapsible={false} />}
        </div>
      </ModalSheet>
    </div>
  );
}
