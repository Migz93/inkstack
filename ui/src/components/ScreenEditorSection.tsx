import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function ScreenEditorSection({ name, title, summary, icon: Icon, children }: {
  name: string;
  title: string;
  summary: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <details name={name} className="group rounded-xl border bg-card open:border-input open:bg-background open:shadow-sm">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[calc(var(--radius)+3px)] px-3 py-2 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring group-open:rounded-b-none group-open:bg-primary group-open:text-primary-foreground group-open:hover:bg-primary sm:px-4 [&::-webkit-details-marker]:hidden">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground group-open:bg-primary-foreground/15 group-open:text-primary-foreground">
          <Icon size={18} aria-hidden />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="break-words text-sm font-semibold leading-tight">{title}</span>
          {summary && <span className="truncate text-xs text-muted-foreground group-open:text-primary-foreground/80">{summary}</span>}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-muted-foreground group-open:rotate-180 group-open:text-primary-foreground" />
      </summary>
      <div className="p-3 sm:p-4">{children}</div>
    </details>
  );
}

export function ScreenEditorSwitch({ label, checked, onChange }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5 text-sm font-medium">
      <span className="min-w-0 break-words">{label}</span>
      <span className="relative inline-flex h-6 w-10 shrink-0">
        <input type="checkbox" role="switch" className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
          checked={checked} onChange={event => onChange(event.target.checked)} />
        <span aria-hidden className="absolute inset-0 rounded-full bg-muted-foreground/40 peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-50" />
        <span aria-hidden className="absolute left-1 top-1 size-4 rounded-full bg-card shadow-sm peer-checked:translate-x-4 peer-disabled:opacity-50" />
      </span>
    </label>
  );
}
