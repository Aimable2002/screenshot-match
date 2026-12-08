import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  icon: Icon,
  tagline,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  icon?: LucideIcon;
  /** Short handwritten-style note beside the mascot, e.g. "Test. Learn. Grow!" */
  tagline?: string;
  /** Optional banner rendered inside the header surface (hero strip). */
  children?: ReactNode;
}) {
  return (
    <div className={cn("workspace-page-header", children && "workspace-page-header-banner")}>
      <div className="workspace-header-row">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          {Icon && (
            <span className="workspace-header-icon">
              <Icon className="h-6 w-6" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl font-bold sm:text-[1.75rem]">{title}</h1>
            {description && <p className="mt-1 text-sm">{description}</p>}
          </div>
        </div>
        {actions && <div className="workspace-header-actions flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
      {tagline && <span className="workspace-header-tagline" aria-hidden>{tagline}</span>}
      {children && <div className="workspace-header-banner">{children}</div>}
    </div>
  );
}

/** Tab strip matching the reference underline tabs. */
export function WorkspaceTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ id: T; label: string; icon?: LucideIcon; count?: number }>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" className="workspace-tabs">
      {tabs.map(({ id, label, icon: Icon, count }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className="workspace-tab"
        >
          {Icon && <Icon className="h-4 w-4" />}
          {label}
          {count !== undefined && <span className="num">({count})</span>}
        </button>
      ))}
    </div>
  );
}

export function Panel({
  title,
  description,
  icon: Icon,
  action,
  children,
  className,
}: {
  title?: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("workspace-panel rounded-2xl border border-border bg-card p-5 shadow-card", className)}>
      {title && (
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            {Icon && <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />}
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold">{title}</h2>
              {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
            </div>
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Metric tile. `value` is null until real data exists, shown as a dash, never as a fake figure. */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string | null;
  hint?: string;
  icon?: LucideIcon;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border p-5 shadow-card",
        accent ? "border-midnight bg-midnight text-cloud" : "border-border bg-card",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", accent ? "bg-cloud/10 text-mint" : "bg-accent text-primary")}>
              <Icon className="h-[18px] w-[18px]" />
            </span>
          )}
          <p className={cn("truncate text-sm font-semibold", accent ? "text-cloud/80" : "text-foreground")}>
            {label}
          </p>
        </div>
      </div>
      <p className={cn("num mt-3 font-display text-2xl font-bold", accent && value && "text-mint")}>
        {value ?? "—"}
      </p>
      {hint && (
        <p className={cn("mt-1 text-xs", accent ? "text-cloud/55" : "text-muted-foreground")}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl px-6 py-8 text-center">
      <span className="grid h-16 w-16 place-items-center rounded-full bg-accent text-primary ring-8 ring-accent/40">
        <Icon className="h-7 w-7" />
      </span>
      <h3 className="mt-4 font-bold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

const tones = {
  active: "bg-success/12 text-success",
  paused: "bg-warning/15 text-[oklch(0.5_0.12_70)]",
  failed: "bg-destructive/10 text-destructive",
  pending: "bg-secondary text-muted-foreground",
} as const;

export function StatusBadge({
  status,
  children,
}: {
  status: keyof typeof tones;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        tones[status],
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}
