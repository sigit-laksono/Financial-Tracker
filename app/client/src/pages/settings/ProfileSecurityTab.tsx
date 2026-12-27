import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { TextInput } from "@astryxdesign/core/TextInput";
import { EyeIcon, EyeOffIcon, LockIcon, MoonIcon, SunIcon } from "../../components/Icons";
import { Badge, Button } from "../../components/UI";
import { api, ApiError } from "../../lib/api";

export type ThemePref = "light" | "dark" | "system";

export function ProfileSecurityTab({
  theme,
  pinConfigured,
  onThemeChange,
  onAuthChanged,
  onToast,
}: {
  theme: ThemePref;
  pinConfigured: boolean;
  onThemeChange: (next: ThemePref) => void;
  onAuthChanged: () => void;
  onToast: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [pinError, setPinError] = useState("");
  const [isPending, setIsPending] = useState(false);

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPinError("");
    setIsPending(true);
    try {
      if (!pinConfigured) {
        if (newPin.trim().length < 4) {
          setPinError("PIN minimal 4 karakter.");
          return;
        }
        await api.setupPin(newPin.trim());
        setNewPin("");
        onAuthChanged();
        onToast("PIN keamanan diaktifkan");
        return;
      }
      await api.changePin(currentPin, newPin.trim() || null);
      setCurrentPin("");
      setNewPin("");
      onAuthChanged();
      onToast(newPin.trim() ? "PIN diperbarui" : "Kunci PIN dinonaktifkan");
    } catch (err) {
      setPinError(err instanceof ApiError ? err.message : "Gagal memperbarui PIN.");
    } finally {
      setIsPending(false);
    }
  };

  const runLock = async (request: () => Promise<void>) => {
    setPinError("");
    setIsPending(true);
    try {
      await request();
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth-status",
      });
      onAuthChanged();
    } catch (err) {
      setPinError(
        err instanceof ApiError
          ? err.message
          : "Gagal mengunci sesi. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Card variant="default" padding={5}>
        <div className="space-y-4">
          <div>
            <h2 className="text-base font-bold text-[var(--color-text-primary)]">Tampilan Tema</h2>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
              Sesuaikan preferensi pencahayaan layar untuk kenyamanan visual Anda.
            </p>
          </div>
          <SegmentedControl
            label="Pilih tema tampilan"
            layout="fill"
            size="lg"
            value={theme}
            onChange={(val) => onThemeChange(val as ThemePref)}
          >
            <SegmentedControlItem
              value="light"
              label="Terang"
              icon={<SunIcon className="w-4 h-4" />}
            />
            <SegmentedControlItem
              value="dark"
              label="Gelap"
              icon={<MoonIcon className="w-4 h-4" />}
            />
            <SegmentedControlItem value="system" label="Sistem" />
          </SegmentedControl>
        </div>
      </Card>

      <Card variant="default" padding={5}>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LockIcon className="w-4 h-4 text-[var(--color-text-primary)]" />
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">
                Keamanan &amp; Kunci PIN
              </h2>
            </div>
            <Badge tone={pinConfigured ? "soft" : "neutral"}>
              {pinConfigured ? "PIN Aktif" : "Belum Diatur"}
            </Badge>
          </div>

          <p className="text-xs text-[var(--color-text-secondary)]">
            Proteksi privasi catatan keuangan Anda saat perangkat ditinggal atau berpindah tangan.
          </p>

          <form onSubmit={handlePinSubmit} className="space-y-3.5">
            {pinConfigured && (
              <TextInput
                type={showPin ? "text" : "password"}
                label="PIN Saat Ini"
                value={currentPin}
                onChange={setCurrentPin}
                placeholder="••••"
                autoComplete="current-password"
                width="100%"
              />
            )}
            <TextInput
              type={showPin ? "text" : "password"}
              label={
                pinConfigured
                  ? "PIN Baru (kosongkan jika ingin mematikan kunci)"
                  : "Buat PIN Baru (minimal 4 karakter)"
              }
              value={newPin}
              onChange={setNewPin}
              placeholder="••••"
              autoComplete="new-password"
              width="100%"
            />

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1 text-xs font-semibold text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-text-primary)]"
              >
                {showPin ? <EyeOffIcon className="h-3.5 w-3.5" /> : <EyeIcon className="h-3.5 w-3.5" />}
                <span>{showPin ? "Sembunyikan PIN" : "Tampilkan PIN"}</span>
              </button>
            </div>

            {pinError && <Banner status="error" title={pinError} collapsible={false} />}

            <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--color-border)] pt-3 sm:flex-row sm:flex-wrap sm:items-center">
              {pinConfigured && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    disabled={isPending}
                    onClick={() =>
                      runLock(async () => {
                        await api.logout();
                      })
                    }
                  >
                    Kunci Sekarang
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={isPending}
                    onClick={() =>
                      runLock(async () => {
                        await api.logoutAll();
                        onToast("Semua sesi perangkat lain dicabut");
                      })
                    }
                  >
                    Kunci Semua Sesi
                  </Button>
                </div>
              )}
              <Button type="submit" disabled={isPending} isLoading={isPending} className="sm:ml-auto">
                {pinConfigured ? "Simpan PIN" : "Aktifkan PIN"}
              </Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
