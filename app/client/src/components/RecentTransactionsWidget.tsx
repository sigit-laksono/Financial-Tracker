import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import type { TransactionDto } from "../lib/api";
import { formatRupiah, formatShortDate } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { ReceiptIcon } from "./Icons";
import { Button } from "./UI";

const MAX_ITEMS = 3;

export function RecentTransactionsWidget({
  transactions = [],
  onOpenTransactions,
  onAddTransaction,
}: {
  transactions?: TransactionDto[];
  onOpenTransactions: () => void;
  onAddTransaction?: () => void;
}) {
  const { isMasked } = usePrivacyMode();
  const recentItems = transactions.slice(0, MAX_ITEMS);

  return (
    <Card variant="default" padding={4} className="h-full">
      <div className="flex h-full flex-col justify-between">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Transaksi Terbaru
            </h2>
            <span className="text-[11px] text-[var(--color-text-secondary)]">
              Aktivitas pengeluaran &amp; pemasukan
            </span>
          </div>
          <Button variant="ghost" size="sm" onClick={onOpenTransactions}>
            Lihat Semua
          </Button>
        </div>

        <div className="flex-1 py-3">
          {recentItems.length === 0 ? (
            <EmptyState
              isCompact
              icon={<ReceiptIcon className="w-6 h-6" />}
              title="Belum ada data"
              description="Transaksi pada siklus ini akan muncul di sini."
              actions={
                onAddTransaction ? (
                  <Button variant="secondary" size="sm" onClick={onAddTransaction}>
                    + Catat Transaksi
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2">
              {recentItems.map((tx) => {
                const isInflow =
                  tx.type === "income" ||
                  tx.type === "debt_collection" ||
                  tx.type === "loan_disbursement";
                const isTransfer = tx.type === "transfer";

                return (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-background-muted)] p-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                          isMasked
                            ? "border border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-secondary)]"
                            : isInflow
                              ? "bg-[var(--color-success-muted)] text-[var(--color-on-success-muted)]"
                              : isTransfer
                                ? "border border-[var(--color-border)] bg-[var(--color-background-card)] text-[var(--color-text-secondary)]"
                                : "bg-[var(--color-error-muted)] text-[var(--color-on-error-muted)]"
                        }`}
                      >
                        {isInflow ? "↓" : isTransfer ? "⇄" : "↑"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-[var(--color-text-primary)] sm:text-sm">
                          {tx.merchant || tx.category}
                        </p>
                        <p className="truncate text-[11px] text-[var(--color-text-secondary)]">
                          {tx.category} · {tx.walletName}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p
                        className={`tabular-nums font-mono text-xs font-bold ${
                          isMasked
                            ? "text-[var(--color-text-secondary)]"
                            : isInflow
                              ? "text-[var(--color-text-success)]"
                              : isTransfer
                                ? "text-[var(--color-text-primary)]"
                                : "text-[var(--color-text-error)]"
                        }`}
                      >
                        {isMasked ? "" : isInflow ? "+" : isTransfer ? "" : "−"}
                        {formatRupiah(tx.amount, isMasked)}
                      </p>
                      <p className="text-[10px] text-[var(--color-text-secondary)]">
                        {formatShortDate(tx.transactionDate)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
