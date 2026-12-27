import { useMemo, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import type { CycleTimelineNode } from "../lib/api";
import { formatCompactRupiah, formatRupiah, formatShortDate } from "../lib/format";
import { usePrivacyMode } from "../lib/usePrivacyMode";
import { AlertIcon, CalendarIcon, CheckIcon, ClockIcon } from "./Icons";
import { Badge, Button, Card } from "./UI";

export function CycleTimeline({
  nodes,
  title = "Timeline Siklus & Jatuh Tempo",
  subtitle = "Kronologi tanggal penting siklus kartu kredit, cicilan, piutang, dan gajian.",
  onPayInstallment,
}: {
  nodes: CycleTimelineNode[];
  title?: string;
  subtitle?: string;
  onPayInstallment?: (installmentId: number) => void;
}) {
  const { isMasked } = usePrivacyMode();
  const [filter, setFilter] = useState<"all" | "attention" | "upcoming">("all");

  const counts = useMemo(() => {
    let done = 0;
    let today = 0;
    let upcoming = 0;
    let overdue = 0;
    for (const n of nodes) {
      if (n.status === "done") done++;
      else if (n.status === "due_today") today++;
      else if (n.status === "upcoming") upcoming++;
      else if (n.status === "overdue") overdue++;
    }
    return { done, today, upcoming, overdue, total: nodes.length };
  }, [nodes]);

  const filteredNodes = useMemo(() => {
    if (filter === "attention") {
      return nodes.filter((n) => n.status === "due_today" || n.status === "overdue");
    }
    if (filter === "upcoming") {
      return nodes.filter((n) => n.status === "upcoming" || n.status === "due_today");
    }
    return nodes;
  }, [nodes, filter]);

  const cashflowRiskNotice = useMemo(() => {
    const ccNode = nodes.find((n) => n.category === "cc_payment" && n.status !== "done");
    const gajianNode = nodes.find((n) => n.category === "gajian");
    if (!ccNode || !gajianNode || !ccNode.amount || ccNode.amount <= 0) return null;
    const ccDate = ccNode.date;
    const gajianDate = gajianNode.date;
    if (ccDate < gajianDate) {
      return {
        type: "warning" as const,
        text: `Tagihan kartu kredit jatuh tempo (${formatShortDate(ccDate)}) sebelum hari gajian (${formatShortDate(gajianDate)}). Pastikan kas mencukupi sebelum tanggal tersebut.`,
      };
    }
    return {
      type: "success" as const,
      text: `Tagihan kartu kredit jatuh tempo (${formatShortDate(ccDate)}) pada/setelah tanggal gajian (${formatShortDate(gajianDate)}).`,
    };
  }, [nodes]);

  const getStatusBadge = (
    status: CycleTimelineNode["status"],
    category?: CycleTimelineNode["category"],
  ) => {
    switch (status) {
      case "done":
        return (
          <Badge tone="soft">
            <span className="inline-flex items-center gap-1">
              <CheckIcon className="w-3 h-3" />
              Selesai
            </span>
          </Badge>
        );
      case "due_today":
        return <Badge tone="highlight">Hari Ini</Badge>;
      case "overdue":
        return (
          <Badge tone={category === "gajian" ? "neutral" : "danger"}>
            <span className="inline-flex items-center gap-1">
              <AlertIcon className="w-3 h-3" />
              {category === "gajian" ? "Belum Diterima" : "Terlewat"}
            </span>
          </Badge>
        );
      default:
        return (
          <Badge tone="neutral">
            <span className="inline-flex items-center gap-1">
              <ClockIcon className="w-3 h-3" />
              Mendatang
            </span>
          </Badge>
        );
    }
  };

  const getCategoryColor = (category: CycleTimelineNode["category"]) => {
    switch (category) {
      case "cc_cutoff":
      case "cc_statement":
        return "border-l-4 border-l-[var(--color-text-secondary)]";
      case "cc_payment":
        return "border-l-4 border-l-[var(--color-warning)]";
      case "gajian":
        return "border-l-4 border-l-[var(--color-success)]";
      case "debt_due":
      case "receivable_due":
        return "border-l-4 border-l-[var(--color-accent)]";
      default:
        return "border-l-4 border-l-[var(--color-border)]";
    }
  };

  if (!nodes || nodes.length === 0) {
    return (
      <Card className="space-y-2">
        <h3 className="text-base font-bold text-[var(--color-text-primary)]">{title}</h3>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Belum ada jadwal jatuh tempo atau siklus tagihan pada periode ini.
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-4">
      {cashflowRiskNotice && (
        <Banner
          status={cashflowRiskNotice.type}
          title={
            cashflowRiskNotice.type === "warning" ? "Perhatian Arus Kas" : "Arus Kas Terkendali"
          }
          description={cashflowRiskNotice.text}
          collapsible={false}
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-5 h-5 text-[var(--color-text-primary)]" />
            <h2 className="text-base font-bold text-[var(--color-text-primary)]">{title}</h2>
          </div>
          {subtitle && (
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{subtitle}</p>
          )}
        </div>

        <SegmentedControl
          label="Filter status timeline"
          size="sm"
          value={filter}
          onChange={(val) => setFilter(val as "all" | "attention" | "upcoming")}
        >
          <SegmentedControlItem value="all" label={`Semua (${counts.total})`} />
          {(counts.today > 0 || counts.overdue > 0) && (
            <SegmentedControlItem
              value="attention"
              label={`Perlu Bayar (${counts.today + counts.overdue})`}
            />
          )}
          <SegmentedControlItem
            value="upcoming"
            label={`Mendatang (${counts.upcoming + counts.today})`}
          />
        </SegmentedControl>
      </div>

      <div className="hidden overflow-x-auto pb-2 lg:block">
        <div className="flex min-w-full items-stretch gap-3">
          {filteredNodes.map((node) => {
            const isToday = node.status === "due_today";
            const isOverdue = node.status === "overdue";
            const dayNumber = node.date.split("-")[2];

            return (
              <div
                key={node.id}
                className={`relative flex min-w-[210px] max-w-[240px] flex-col justify-between rounded-[12px] border p-3.5 ${getCategoryColor(
                  node.category,
                )} ${
                  isToday
                    ? "border-[var(--color-border-warning)] bg-[var(--color-background-muted)]"
                    : isOverdue
                      ? "border-[var(--color-border-error)] bg-[var(--color-background-muted)]"
                      : "border-[var(--color-border)] bg-[var(--color-background-card)]"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="tabular-nums font-mono text-xs font-bold text-[var(--color-text-secondary)]">
                      Tgl {dayNumber} ({formatShortDate(node.date)})
                    </span>
                    {getStatusBadge(node.status, node.category)}
                  </div>
                  <h3 className="line-clamp-2 text-sm font-bold leading-tight text-[var(--color-text-primary)]">
                    {node.title}
                  </h3>
                  {node.badge && (
                    <span className="inline-block rounded-md bg-[var(--color-background-muted)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--color-text-secondary)]">
                      {node.badge}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                  <span className="tabular-nums font-mono text-sm font-bold text-[var(--color-text-primary)]">
                    {node.amount !== null ? formatRupiah(node.amount, isMasked) : "-"}
                  </span>
                  {node.installmentId &&
                    (node.status === "due_today" ||
                      node.status === "overdue" ||
                      node.status === "upcoming") &&
                    onPayInstallment && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onPayInstallment(node.installmentId!)}
                      >
                        Bayar
                      </Button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="divide-y divide-[var(--color-border)] rounded-[12px] border border-[var(--color-border)] lg:hidden">
        {filteredNodes.map((node) => {
          const isToday = node.status === "due_today";
          const isOverdue = node.status === "overdue";
          const dayNumber = node.date.split("-")[2];

          return (
            <div
              key={node.id}
              className={`flex flex-wrap items-center justify-between gap-3 p-3.5 ${getCategoryColor(
                node.category,
              )} ${
                isToday || isOverdue
                  ? "bg-[var(--color-background-muted)]"
                  : "bg-[var(--color-background-card)]"
              }`}
            >
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-[10px] border tabular-nums ${
                    isToday
                      ? "border-[var(--color-warning)] bg-[var(--color-warning)] font-bold text-[var(--color-on-warning)]"
                      : isOverdue
                        ? "border-[var(--color-error)] bg-[var(--color-error)] font-bold text-[var(--color-on-error)]"
                        : "border-[var(--color-border)] bg-[var(--color-background-muted)] font-bold text-[var(--color-text-primary)]"
                  }`}
                >
                  <span className="text-[10px] uppercase tracking-wider opacity-80">TGL</span>
                  <span className="text-base font-bold leading-none">{dayNumber}</span>
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-[var(--color-text-primary)]">
                      {node.title}
                    </span>
                    {getStatusBadge(node.status, node.category)}
                  </div>
                  <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                    {formatShortDate(node.date)} {node.badge ? `· ${node.badge}` : ""}
                  </p>
                </div>
              </div>

              <div className="ml-auto flex items-center gap-2">
                {node.amount !== null && (
                  <span className="tabular-nums font-mono text-sm font-bold text-[var(--color-text-primary)]">
                    {formatCompactRupiah(node.amount, isMasked)}
                  </span>
                )}
                {node.installmentId &&
                  (node.status === "due_today" ||
                    node.status === "overdue" ||
                    node.status === "upcoming") &&
                  onPayInstallment && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onPayInstallment(node.installmentId!)}
                    >
                      Bayar
                    </Button>
                  )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
