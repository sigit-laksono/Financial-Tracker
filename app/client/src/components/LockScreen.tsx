import { useState, type CSSProperties, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError } from "../lib/api";
import { EyeIcon, EyeOffIcon, LockIcon, MoonIcon, SunIcon } from "./Icons";

const MIN_PIN_LENGTH = 4;

export function LockScreen({
  mode = "unlock",
  isDarkActive = false,
  onToggleTheme,
  onUnlocked,
}: {
  /** "setup" is shown when the server requires a PIN but none has been created yet. */
  mode?: "unlock" | "setup";
  isDarkActive?: boolean;
  onToggleTheme?: () => void;
  onUnlocked: () => void;
}) {
  const isSetup = mode === "setup";
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = pin.trim();
    if (!trimmed) {
      setError(
        isSetup
          ? "Buat PIN atau kata sandi untuk mengamankan aplikasi."
          : "Masukkan PIN atau kata sandi untuk membuka aplikasi.",
      );
      return;
    }
    if (isSetup) {
      if (trimmed.length < MIN_PIN_LENGTH) {
        setError(`PIN minimal ${MIN_PIN_LENGTH} karakter.`);
        return;
      }
      if (trimmed !== confirmPin.trim()) {
        setError("Konfirmasi PIN tidak sama.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      if (isSetup) {
        await api.setupPin(trimmed);
      } else {
        await api.login(trimmed);
      }
      onUnlocked();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : isSetup
            ? "Gagal menyimpan PIN."
            : "Gagal memverifikasi PIN.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[var(--color-background-body)] p-3 sm:p-5">
      <div className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col justify-between rounded-[var(--radius-page)] border border-[var(--color-border)] bg-[var(--bento-canvas,var(--color-background-card))] p-5 sm:p-8 lg:p-10">
        {/* Top Brand & Utility Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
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
            <div>
              <span className="block text-base font-extrabold leading-none tracking-tight text-[var(--color-text-primary)]">
                UANG
              </span>
              <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                Financial Tracker
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-emphasized)] hover:text-[var(--color-text-primary)]"
              >
                {isDarkActive ? (
                  <SunIcon className="h-3.5 w-3.5" />
                ) : (
                  <MoonIcon className="h-3.5 w-3.5" />
                )}
                <span>{isDarkActive ? "Gelap" : "Terang"}</span>
              </button>
            )}
            <span className="inline-flex h-9 items-center gap-2 rounded-[9px] border border-[var(--color-border)] bg-[var(--color-background-card)] px-3.5 text-xs font-semibold text-[var(--color-text-primary)]">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  isSetup ? "bg-[var(--color-warning)]" : "bg-[var(--color-accent)]"
                }`}
              />
              <span>{isSetup ? "Setup PIN Awal" : "Sesi Terkunci"}</span>
            </span>
          </div>
        </header>

        {/* Center 2-Column Bento Auth Grid */}
        <div className="my-8 grid grid-cols-1 items-center gap-8 lg:my-10 lg:grid-cols-12 lg:gap-10">
          {/* Left: Editorial Headline + Bento Feature Mosaic */}
          <div className="space-y-6 lg:col-span-7">
            <div className="space-y-3">
              <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-[var(--color-text-primary)] sm:text-[2.65rem]">
                {isSetup ? (
                  <>
                    Amankan <span className="text-[var(--color-accent)]">catatanmu.</span>
                  </>
                ) : (
                  <>
                    Kendalikan <span className="text-[var(--color-accent)]">uangmu.</span>
                  </>
                )}
              </h1>
              <p className="max-w-lg text-sm leading-relaxed text-[var(--color-text-secondary)] sm:text-base">
                Pantau arus kas per siklus gajian, saldo dompet harian, jadwal cicilan kartu kredit,
                hingga kekayaan bersih dari satu panel pribadi.
              </p>
            </div>

            {/* Bento Mini Mosaic (Desktop & Tablet) */}
            <div className="hidden grid-cols-3 gap-3.5 sm:grid">
              <div
                style={
                  {
                    "--color-text-primary": "var(--bento-green-fg)",
                  } as CSSProperties
                }
                className="flex min-h-[132px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-green-bg)] p-4 text-[var(--bento-green-fg)]"
              >
                <span className="text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                  Arus Kas
                </span>
                <p className="text-sm font-bold leading-snug text-[var(--bento-green-fg)]">
                  Surplus &amp; defisit tiap siklus gajian
                </p>
              </div>

              <div
                style={
                  {
                    "--color-text-primary": "var(--bento-lavender-fg)",
                  } as CSSProperties
                }
                className="flex min-h-[132px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-lavender-bg)] p-4 text-[var(--bento-lavender-fg)]"
              >
                <span className="text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                  Kartu &amp; Cicilan
                </span>
                <p className="text-sm font-bold leading-snug text-[var(--bento-lavender-fg)]">
                  Tagihan CC &amp; tenor terjaga rapi
                </p>
              </div>

              <div
                style={
                  {
                    "--color-text-primary": "var(--bento-sky-fg)",
                  } as CSSProperties
                }
                className="flex min-h-[132px] flex-col justify-between rounded-[var(--radius-container)] bg-[var(--bento-sky-bg)] p-4 text-[var(--bento-sky-fg)]"
              >
                <span className="text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                  Net Worth
                </span>
                <p className="text-sm font-bold leading-snug text-[var(--bento-sky-fg)]">
                  Rekap aset, tabungan &amp; utang utuh
                </p>
              </div>
            </div>
          </div>

          {/* Right: Elevated Bento Auth Card */}
          <div className="lg:col-span-5">
            <div className="rounded-[var(--radius-container)] border border-[var(--color-border)] bg-[var(--color-background-card)] p-6 sm:p-7">
              <div className="space-y-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[var(--color-text-accent)]">
                      {isSetup ? "Pengaturan Keamanan" : "Akses Pemilik"}
                    </span>
                    <h2 className="text-2xl font-extrabold tracking-tight text-[var(--color-text-primary)]">
                      {isSetup ? "Buat PIN baru" : "Buka sesi UANG"}
                    </h2>
                    <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                      {isSetup
                        ? "Buat PIN pemilik sebelum mulai mencatat keuangan."
                        : "Masukkan PIN atau kata sandi pemilik untuk melanjutkan."}
                    </p>
                  </div>
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[var(--color-accent-muted)] text-[var(--color-text-accent)]">
                    <LockIcon className="h-5 w-5" />
                  </div>
                </div>

                <form onSubmit={submit} className="space-y-4">
                  <div className="space-y-2">
                    <TextInput
                      type={showPin ? "text" : "password"}
                      label={isSetup ? "PIN / Kata Sandi Baru" : "PIN / Kata Sandi"}
                      value={pin}
                      onChange={(val) => setPin(val)}
                      autoComplete={isSetup ? "new-password" : "current-password"}
                      placeholder={isSetup ? `Minimal ${MIN_PIN_LENGTH} karakter` : "Masukkan PIN"}
                      width="100%"
                      size="lg"
                      isRequired
                    />

                    {isSetup && (
                      <TextInput
                        type={showPin ? "text" : "password"}
                        label="Ulangi PIN"
                        value={confirmPin}
                        onChange={(val) => setConfirmPin(val)}
                        autoComplete="new-password"
                        placeholder="Ketik ulang PIN"
                        width="100%"
                        size="lg"
                        isRequired
                      />
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowPin((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-text-primary)]"
                      >
                        {showPin ? (
                          <EyeOffIcon className="h-3.5 w-3.5" />
                        ) : (
                          <EyeIcon className="h-3.5 w-3.5" />
                        )}
                        <span>{showPin ? "Sembunyikan PIN" : "Tampilkan PIN"}</span>
                      </button>
                    </div>
                  </div>

                  {error && <Banner status="error" title={error} collapsible={false} />}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    width="100%"
                    isLoading={busy}
                    label={isSetup ? "Simpan PIN & Buka" : "Buka Aplikasi"}
                  />
                </form>

                <div className="border-t border-[var(--color-border)] pt-4">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Data keuangan disimpan secara pribadi dan sesi terkunci otomatis saat keluar.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Subtle Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-4 text-xs text-[var(--color-text-secondary)]">
          <span>UANG · Personal Financial Tracker</span>
          <span className="font-mono">Local Private Instance</span>
        </footer>
      </div>
    </main>
  );
}
