import {
  Component,
  isValidElement,
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { Badge as AstryxBadge, type BadgeVariant } from "@astryxdesign/core/Badge";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button as AstryxButton, type ButtonVariant as AstryxButtonVariant } from "@astryxdesign/core/Button";
import { Card as AstryxCard } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { IconButton } from "@astryxdesign/core/IconButton";
import { ProgressBar as AstryxProgressBar } from "@astryxdesign/core/ProgressBar";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { AlertIcon, CloseIcon } from "./Icons";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "heroOutline";

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).filter(Boolean).join(" ");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

export function Button({
  variant = "primary",
  className = "",
  children,
  type = "button",
  disabled,
  onClick,
  id,
  name,
  value,
  form,
  title,
  icon,
  endContent,
  "aria-label": ariaLabel,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  isLoading?: boolean;
  size?: "sm" | "md" | "lg";
  icon?: ReactNode;
  endContent?: ReactNode;
}) {
  const variantMap: Record<ButtonVariant, AstryxButtonVariant> = {
    primary: "primary",
    secondary: "secondary",
    ghost: "ghost",
    danger: "destructive",
    heroOutline: "secondary",
  };

  const { isLoading, size = "md", ...nativeRest } = rest;
  const computedLabel = ariaLabel ?? (extractText(children).trim() || title || "Tombol");
  const hasResponsiveWidth = /\b(?:sm|md|lg|xl|2xl):w-/.test(className);
  const isFullWidth = /\bw-full\b/.test(className) && !hasResponsiveWidth;
  const isPlainTextChildren = typeof children === "string" || typeof children === "number";

  return (
    <AstryxButton
      type={type}
      label={computedLabel}
      variant={variantMap[variant]}
      size={size}
      isDisabled={disabled}
      isLoading={isLoading}
      width={isFullWidth ? "100%" : undefined}
      icon={icon}
      endContent={endContent}
      onClick={onClick}
      name={name}
      value={value}
      form={form}
      tooltip={title}
      className={className}
      {...(id ? { id } : {})}
      {...(nativeRest as Record<string, unknown>)}
    >
      {children == null || isPlainTextChildren ? (
        children
      ) : (
        <span className="inline-flex items-center justify-center gap-1.5">{children}</span>
      )}
    </AstryxButton>
  );
}

export type BadgeTone = "neutral" | "primary" | "soft" | "info" | "highlight" | "danger";

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  const variantMap: Record<BadgeTone, BadgeVariant> = {
    neutral: "neutral",
    primary: "green",
    soft: "success",
    info: "info",
    highlight: "warning",
    danger: "error",
  };

  return <AstryxBadge variant={variantMap[tone]} label={children} className={className} />;
}

export function Card({
  children,
  className = "",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  "aria-busy"?: boolean;
  "aria-live"?: "off" | "assertive" | "polite";
}) {
  return (
    <AstryxCard
      variant="default"
      padding={4}
      className={`min-w-0 ${className}`}
      {...rest}
    >
      {children}
    </AstryxCard>
  );
}

export function ProgressBar({
  value,
  tone = "primary",
  label,
}: {
  value: number;
  tone?: "primary" | "highlight" | "danger" | "soft";
  label: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  const variantMap = {
    primary: "accent" as const,
    highlight: "warning" as const,
    danger: "error" as const,
    soft: "success" as const,
  };
  return (
    <AstryxProgressBar
      label={label}
      value={clamped}
      max={100}
      isLabelHidden
      variant={variantMap[tone]}
    />
  );
}

function useIsMobile(breakpointPx = 640): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < breakpointPx : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpointPx - 1}px)`);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpointPx]);
  return isMobile;
}

export type ModalSheetSize = "md" | "lg";

export function ModalSheet({
  open,
  onClose,
  title,
  subtitle,
  size = "md",
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: ModalSheetSize;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const isMobile = useIsMobile(640);
  const handleOpenChange = (next: boolean) => {
    if (!next) onClose();
  };

  if (isMobile) {
    return (
      <BottomSheet
        isOpen={open}
        onOpenChange={handleOpenChange}
        label={title}
        height="capped"
        padding={0}
        purpose="info"
      >
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--color-border)] px-4 pt-1 pb-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-[var(--color-text-primary)]">{title}</h2>
              {subtitle && (
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{subtitle}</p>
              )}
            </div>
            <IconButton
              label="Tutup dialog"
              variant="ghost"
              size="sm"
              icon={<CloseIcon className="w-4 h-4" />}
              onClick={onClose}
            />
          </div>
          <div
            className={`flex-1 overflow-y-auto px-4 py-4 ${footer != null ? "" : "pb-[calc(20px+env(safe-area-inset-bottom))]"}`}
          >
            {children}
          </div>
          {footer != null && (
            <div className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-background-card)] px-4 py-3 pb-[calc(14px+env(safe-area-inset-bottom))]">
              {footer}
            </div>
          )}
        </div>
      </BottomSheet>
    );
  }

  return (
    <Dialog
      isOpen={open}
      onOpenChange={handleOpenChange}
      width={size === "lg" ? 720 : 520}
      maxHeight="85dvh"
      padding={0}
      purpose="info"
      style={{ margin: "auto" }}
    >
      <div className="flex max-h-[85dvh] flex-col">
        <div className="shrink-0 border-b border-[var(--color-border)] px-5 py-4">
          <DialogHeader
            title={title}
            subtitle={subtitle}
            onOpenChange={handleOpenChange}
          />
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer != null && (
          <div className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-background-card)] px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function StateView({
  kind,
  title,
  description,
  actionLabel,
  onAction,
  actionButton,
  icon,
}: {
  kind: "loading" | "empty" | "filtered-empty" | "error";
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  actionButton?: ReactNode;
  icon?: ReactNode;
}) {
  if (kind === "loading") {
    return (
      <Card className="space-y-3" aria-busy={true} aria-live="polite">
        <p className="text-sm font-medium text-[var(--color-text-secondary)]">{title}</p>
        <Skeleton width="66%" height={24} radius={2} index={0} />
        <Skeleton width="100%" height={16} radius={2} index={1} />
        <Skeleton width="80%" height={16} radius={2} index={2} />
      </Card>
    );
  }

  const actions = actionButton ? (
    actionButton
  ) : actionLabel && onAction ? (
    <Button variant={kind === "error" ? "primary" : "secondary"} onClick={onAction}>
      {actionLabel}
    </Button>
  ) : undefined;

  const stateIcon =
    icon ??
    (kind === "error" ? (
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-error)] text-[var(--color-on-error)]">
        <AlertIcon className="w-5 h-5" />
      </span>
    ) : undefined);

  return (
    <Card className="py-6 sm:py-8">
      <EmptyState
        title={title}
        description={description}
        icon={stateIcon}
        actions={actions}
      />
    </Card>
  );
}

export function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ boxShadow: "var(--elevation-float)" }}
      className="fixed bottom-[calc(88px+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-[var(--radius-md,10px)] bg-[var(--color-background-inverted)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-accent)] md:bottom-6"
    >
      {message}
    </div>
  );
}

type ErrorBoundaryState = { hasError: boolean; message: string };

export class ErrorBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; title?: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || "Terjadi kesalahan pada tampilan." };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI ErrorBoundary:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="mx-auto max-w-md p-6">
          <StateView
            kind="error"
            title={this.props.title ?? "Tampilan mengalami kendala"}
            description={this.state.message}
            actionLabel="Coba Lagi"
            onAction={() => this.setState({ hasError: false, message: "" })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
