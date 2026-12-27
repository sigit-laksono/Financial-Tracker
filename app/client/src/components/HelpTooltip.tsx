import { InfoTip } from "@astryxdesign/core/InfoTip";

export function HelpTooltip({
  title,
  content,
  className = "",
}: {
  title: string;
  content: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex align-middle ${className}`}>
      <InfoTip
        label={title}
        size="sm"
        content={
          <div className="max-w-[260px] space-y-1">
            <strong className="block text-xs font-semibold">{title}</strong>
            <p className="text-xs opacity-90">{content}</p>
          </div>
        }
      />
    </span>
  );
}
