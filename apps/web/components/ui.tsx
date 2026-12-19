'use client';
import type { LeadStatus } from '@nova/shared';
import { useT } from '@/lib/i18n';

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(' ');
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-4">
      <div className="min-w-0 flex-[1_1_280px]">
        <h1 className="m-0 text-2xl leading-8 font-semibold">{title}</h1>
        {subtitle && <p className="m-0 text-ink-muted">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}

export function Panel({ children, className, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: 'section' | 'div' }) {
  return (
    <section className={cx('rounded-[14px] border border-line bg-surface', className)} {...rest}>
      {children}
    </section>
  );
}

export function PanelTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-5 py-3">
      <h2 className="m-0 flex-1 text-lg leading-7 font-semibold">{children}</h2>
      {aside}
    </div>
  );
}

export function Stat({
  label,
  value,
  of,
  hint,
  progress,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  of?: React.ReactNode;
  hint?: React.ReactNode;
  progress?: number;
  tone?: 'positive' | 'clock' | 'urgent';
}) {
  const bar = tone === 'positive' ? 'bg-positive' : tone === 'urgent' ? 'bg-urgent' : tone === 'clock' ? 'bg-clock' : 'bg-action';
  const hintColor = tone === 'positive' ? 'text-positive font-semibold' : tone === 'clock' ? 'text-clock-ink' : tone === 'urgent' ? 'text-urgent' : 'text-ink-muted';
  return (
    <div className="rounded-[14px] border border-line bg-surface px-5 py-4">
      <div className="text-[13px] font-medium text-ink-muted">{label}</div>
      <div className="tabular text-[28px] leading-9 font-medium">
        {value}
        {of !== undefined && <span className="ms-1 text-base text-ink-muted">/ {of}</span>}
      </div>
      {progress !== undefined && (
        <div className="mt-2 h-1.5 rounded bg-sunken" aria-hidden="true">
          <div className={cx('h-1.5 rounded', bar)} style={{ width: `${Math.min(100, Math.round(progress * 100))}%` }} />
        </div>
      )}
      {hint && <div className={cx('mt-1 text-[13px]', hintColor)}>{hint}</div>}
    </div>
  );
}

const BADGE: Record<LeadStatus, string> = {
  NEW: 'bg-sunken text-ink',
  CALL_BACK: 'bg-clock-soft text-clock-ink',
  INTERESTED: 'bg-positive-soft text-positive',
  MEETING: 'bg-action-soft text-action',
  NOT_INTERESTED: 'bg-sunken text-ink-muted',
  NOT_REACHABLE: 'bg-reach-soft text-reach',
  RESERVATION: 'bg-eoi-soft text-eoi',
  DONE_DEAL: 'bg-positive text-action-ink',
};

export function OutcomeBadge({ status }: { status: LeadStatus }) {
  const { t } = useT();
  return (
    <span className={cx('inline-block rounded-[4px] px-2 py-0.5 text-xs leading-[18px] font-semibold whitespace-nowrap', BADGE[status])}>
      {t(`actions.${status}`)}
    </span>
  );
}

export function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cx('inline-block rounded-[4px] bg-sunken px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-ink-muted', className)}>{children}</span>;
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'move' | 'ghost' };
export function Button({ variant = 'primary', className, ...rest }: BtnProps) {
  const v = {
    primary: 'bg-action text-action-ink hover:bg-action-hover border border-transparent',
    secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
    move: 'bg-surface text-urgent border border-urgent hover:bg-urgent-soft',
    ghost: 'bg-transparent text-action border border-transparent hover:bg-action-soft',
  }[variant];
  return (
    <button
      className={cx(
        'inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 font-semibold disabled:cursor-not-allowed disabled:opacity-50 max-sm:h-11',
        v,
        className,
      )}
      {...rest}
    />
  );
}

export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx('flex min-w-0 flex-col gap-1 text-[13px] font-medium', className)}>
      {label}
      {children}
    </label>
  );
}

export const inputCls =
  'h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm font-normal text-ink placeholder:text-ink-muted';

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputCls, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, 'h-auto min-h-20 py-2', props.className)} />;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'success' | 'warn'; children: React.ReactNode }) {
  const c = {
    info: 'bg-action-soft text-action',
    error: 'bg-urgent-soft text-urgent',
    success: 'bg-positive-soft text-positive',
    warn: 'bg-clock-soft text-clock-ink',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-lg px-4 py-2.5 text-[13px]', c)}>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-5 py-10 text-center text-ink-muted">{children}</div>;
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="tabular w-full border-separate border-spacing-0 text-sm [&_tbody_tr:last-child_td]:border-b-0 [&_td]:border-b [&_td]:border-line [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-middle [&_th]:border-b [&_th]:border-line [&_th]:bg-sunken [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-start [&_th]:text-[13px] [&_th]:font-medium [&_th]:text-ink-muted">
        {children}
      </table>
    </div>
  );
}

export function Progress({ value, target }: { value: number; target: number }) {
  const p = target ? Math.min(1, value / target) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="tabular w-14 shrink-0">
        {value}
        <span className="text-ink-muted">/{target}</span>
      </span>
      <span className="h-1.5 w-20 rounded bg-sunken" aria-hidden="true">
        <span className={cx('block h-1.5 rounded', p >= 1 ? 'bg-positive' : 'bg-action')} style={{ width: `${p * 100}%` }} />
      </span>
    </div>
  );
}
