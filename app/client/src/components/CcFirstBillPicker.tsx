import { useMemo, useState } from "react";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  ccCycleForDate,
  ccDueDateForCycle,
  ccPostingDateInCycle,
  isValidIsoDate,
  shiftMonth,
} from "../../../shared/src/dates";
import { formatMonthTitle, formatShortDate, jakartaToday } from "../lib/format";

export function CcFirstBillPicker({
  id: _id,
  label,
  value,
  onChange,
  cutoffDay,
  paymentDay,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (postingDate: string) => void;
  cutoffDay: number;
  paymentDay: number;
  labelClass?: string;
  selectClass?: string;
}) {
  const initialCycle = isValidIsoDate(value)
    ? ccCycleForDate(value, cutoffDay)
    : ccCycleForDate(jakartaToday(), cutoffDay);
  const [cycleKey, setCycleKey] = useState(initialCycle);
  const [postingDayInput, setPostingDayInput] = useState(() =>
    isValidIsoDate(value) ? String(Number(value.slice(8, 10))) : "",
  );

  const cycleOptions = useMemo(() => {
    const current = ccCycleForDate(jakartaToday(), cutoffDay);
    const first = [initialCycle, shiftMonth(current, -1)].sort()[0] ?? current;
    const options: string[] = [];
    for (let key = first; key <= shiftMonth(current, 12); key = shiftMonth(key, 1)) {
      options.push(key);
    }
    return options;
  }, [cutoffDay, initialCycle]);

  const postingDay = Number(postingDayInput) || null;
  const postingDate = ccPostingDateInCycle(cycleKey, cutoffDay, postingDay);

  const emit = (nextCycle: string, nextDayInput: string) => {
    const next = ccPostingDateInCycle(nextCycle, cutoffDay, Number(nextDayInput) || null);
    onChange(next ?? "");
  };

  return (
    <div className="space-y-2.5">
      <Selector
        label={label}
        value={cycleKey}
        onChange={(next) => {
          if (!next) return;
          setCycleKey(next);
          emit(next, postingDayInput);
        }}
        options={cycleOptions.map((key) => ({
          value: key,
          label: `${formatMonthTitle(key)} · jatuh tempo ${formatShortDate(ccDueDateForCycle(key, cutoffDay, paymentDay))}`,
        }))}
        width="100%"
      />

      <div className="flex items-end gap-2">
        <div className="w-full max-w-[260px]">
          <TextInput
            label="Tanggal posting di invoice (opsional)"
            value={postingDayInput}
            inputMode="numeric"
            placeholder="29"
            size="sm"
            width="100%"
            onChange={(val) => {
              const digits = val.replace(/\D/g, "").slice(0, 2);
              const clamped = digits && Number(digits) > 31 ? "31" : digits;
              setPostingDayInput(clamped);
              emit(cycleKey, clamped);
            }}
          />
        </div>
      </div>

      {postingDate ? (
        <p className="text-[11px] text-[var(--color-text-secondary)]">
          Cicilan diposting {formatShortDate(postingDate)}, masuk tagihan{" "}
          {formatMonthTitle(cycleKey)}, dibayar{" "}
          {formatShortDate(ccDueDateForCycle(cycleKey, cutoffDay, paymentDay))}.
        </p>
      ) : (
        <p role="alert" className="text-[11px] font-semibold text-[var(--color-text-error)]">
          Tanggal {postingDayInput} tidak ada di siklus tagihan {formatMonthTitle(cycleKey)}.
        </p>
      )}
    </div>
  );
}
