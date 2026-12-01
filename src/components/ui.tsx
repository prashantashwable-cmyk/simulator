import { useId, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

export function GlassPanel({
  title,
  icon: Icon,
  right,
  children,
  className,
  bodyClassName,
  testId,
}: {
  title?: string;
  icon?: LucideIcon;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  testId?: string;
}) {
  return (
    <section className={cx('glass p-3', className)} data-testid={testId}>
      {title && (
        <header className="mb-2.5 flex items-center gap-2">
          {Icon && <Icon className="h-5 w-5 text-gold" strokeWidth={1.8} aria-hidden />}
          <h2 className="font-display text-[15px] font-semibold tracking-wide text-white">{title}</h2>
          <div className="ml-auto">{right}</div>
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  hint,
  onChange,
  format,
  icon: Icon,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  hint?: string;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  icon?: LucideIcon;
  testId?: string;
}) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const shown = format ? format(value) : `${value.toFixed(decimals)}${unit === '×' ? '×' : ''}`;
  return (
    <div className="grid grid-cols-[minmax(0,7.2rem)_1fr_auto] items-center gap-2 py-0.5" title={hint}>
      <label htmlFor={id} className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] text-mist">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-gold/80" aria-hidden />}
        <span className="truncate">{label}</span>
      </label>
      <input
        id={id}
        data-testid={testId}
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${shown}${unit && unit !== '×' ? ` ${unit}` : ''}`}
        style={{ ['--fill' as string]: `${pct}%` }}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      <output htmlFor={id} className="value-box text-[12px] text-white">
        {shown}
      </output>
    </div>
  );
}

export function Toggle({ label, checked, onChange, icon: Icon, testId, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; icon?: LucideIcon; testId?: string; hint?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      title={hint}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] text-white/90 hover:bg-white/5"
    >
      {Icon && <Icon className="h-4 w-4 text-gold/90" aria-hidden />}
      <span className="flex-1">{label}</span>
      <span className={cx('relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-neon shadow-[0_0_12px_rgba(255,46,136,0.7)]' : 'bg-white/15')}>
        <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform', checked ? 'translate-x-4' : 'translate-x-0.5')} />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  testId,
}: {
  options: { value: T; label: ReactNode; icon?: LucideIcon }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  testId?: string;
}) {
  return (
    <div role="tablist" data-testid={testId} className={cx('flex gap-1 rounded-xl bg-black/30 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          type="button"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/5 px-2 py-1.5 text-[12.5px] font-medium transition',
            o.value === value ? 'is-active text-white' : 'text-mist hover:bg-white/5',
          )}
        >
          {o.icon && <o.icon className="h-4 w-4" aria-hidden />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onClick,
  active,
  className,
  testId,
  disabled,
  size = 'md',
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  active?: boolean;
  className?: string;
  testId?: string;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const s = size === 'lg' ? 'h-14 w-14' : size === 'sm' ? 'h-8 w-8' : 'h-10 w-10';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-center rounded-xl border border-white/10 text-white transition disabled:opacity-40',
        s,
        active ? 'is-active' : 'bg-black/35 backdrop-blur hover:bg-white/10',
        className,
      )}
    >
      <Icon className={size === 'lg' ? 'h-7 w-7' : 'h-5 w-5'} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

export function Badge({ children, tone = 'gold', className }: { children: ReactNode; tone?: 'gold' | 'neon' | 'muted'; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider',
        tone === 'gold' && 'border border-gold/60 bg-black/50 text-gold-soft',
        tone === 'neon' && 'border border-neon/60 bg-black/50 text-neon-soft',
        tone === 'muted' && 'border border-white/15 bg-black/40 text-mist',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Unavailable({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-white/15 bg-black/20 px-2.5 py-2 text-[12px] text-mist">
      <span className="mr-1 font-semibold text-gold-soft">Unavailable:</span>
      {children}
    </p>
  );
}
