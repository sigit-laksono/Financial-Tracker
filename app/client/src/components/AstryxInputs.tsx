import { TextInput } from "@astryxdesign/core/TextInput";

type IsoDateStr =
  `${number}${number}${number}${number}-${number}${number}-${number}${number}`;

export function toIsoDate(raw: string): IsoDateStr | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? (raw as IsoDateStr) : undefined;
}

export function formatLongDateId(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

/** Formats a digits-only string with Indonesian thousand separators (e.g. "1000000" -> "1.000.000"). */
export function formatDigitsId(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function RupiahInput({
  label,
  value,
  onChange,
  isLabelHidden = false,
  description,
  placeholder = "0",
  isDisabled = false,
  isRequired = false,
  isOptional = false,
  allowNegative = false,
  size = "md",
  status,
  hasAutoFocus = false,
  htmlName,
  labelTooltip,
  onEnter,
}: {
  label: string;
  value: string;
  onChange: (rawDigits: string) => void;
  isLabelHidden?: boolean;
  description?: string;
  placeholder?: string;
  isDisabled?: boolean;
  isRequired?: boolean;
  isOptional?: boolean;
  allowNegative?: boolean;
  size?: "sm" | "md" | "lg";
  status?: { type: "error" | "warning" | "success"; message?: string };
  hasAutoFocus?: boolean;
  htmlName?: string;
  labelTooltip?: string;
  onEnter?: () => void;
}) {
  const isNeg = allowNegative && value.trim().startsWith("-");
  const formatted = `${isNeg ? "-" : ""}${formatDigitsId(value)}`;

  return (
    <TextInput
      label={label}
      isLabelHidden={isLabelHidden}
      description={description}
      value={formatted}
      onChange={(next) => {
        if (allowNegative) {
          const trimmed = next.trim();
          const negative = trimmed.startsWith("-");
          const digits = trimmed.replace(/\D/g, "");
          onChange(negative ? `-${digits}` : digits);
        } else {
          onChange(next.replace(/\D/g, ""));
        }
      }}
      placeholder={placeholder}
      isDisabled={isDisabled}
      isRequired={isRequired}
      isOptional={isOptional}
      size={size}
      width="100%"
      inputMode="numeric"
      hasAutoFocus={hasAutoFocus}
      htmlName={htmlName}
      labelTooltip={labelTooltip}
      status={status}
      onEnter={onEnter}
      startIcon={
        <span className="text-xs font-semibold text-[var(--color-text-secondary)] select-none">
          Rp
        </span>
      }
    />
  );
}
