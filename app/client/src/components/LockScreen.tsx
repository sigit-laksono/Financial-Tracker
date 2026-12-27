import { useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, ApiError } from "../lib/api";
import { LockIcon } from "./Icons";

const MIN_PIN_LENGTH = 4;

export function LockScreen({
  mode = "unlock",
  onUnlocked,
}: {
  /** "setup" is shown when the server requires a PIN but none has been created yet. */
  mode?: "unlock" | "setup";
  onUnlocked: () => void;
}) {
  const isSetup = mode === "setup";
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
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
    <main className="flex min-h-[100dvh] items-center justify-center bg-[var(--color-background-body)] px-4 py-8">
      <Card variant="default" padding={6} className="w-full max-w-sm">
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--color-background-inverted)] text-[var(--color-on-accent)]">
              <LockIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[var(--color-text-primary)]">
                Financial Tracker
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {isSetup
                  ? "Buat PIN pemilik sebelum mulai memakai aplikasi"
                  : "Masukkan PIN pemilik untuk membuka"}
              </p>
            </div>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <TextInput
              type="password"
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
                type="password"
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

            {error && (
              <Banner status="error" title={error} collapsible={false} />
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              width="100%"
              isLoading={busy}
              label={isSetup ? "Simpan PIN & Buka" : "Buka Aplikasi"}
            />
          </form>
        </div>
      </Card>
    </main>
  );
}
