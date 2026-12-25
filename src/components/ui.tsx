import { AlertTriangle, ChevronLeft, ChevronRight, CircleCheck, CircleX, Info } from 'lucide-react';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// -------------------------------------------------------------- buttons ---

export type ButtonLook = 'primary' | 'secondary' | 'quiet' | 'danger';

const LOOKS: Record<ButtonLook, string> = {
  primary: 'border border-ink bg-ink text-white hover:bg-ink/85',
  secondary: 'border border-edge bg-white hover:border-ink',
  quiet: 'border border-transparent hover:bg-sunk',
  danger: 'border border-danger bg-white text-danger hover:bg-danger-soft',
};

export const buttonClass = (look: ButtonLook = 'secondary', className?: string) =>
  cx(
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-4 text-base leading-tight font-medium transition-colors md:min-h-10',
    'disabled:cursor-not-allowed disabled:opacity-50',
    LOOKS[look],
    className,
  );

type ButtonProps = ComponentProps<'button'> & { look?: ButtonLook };
export function Button({ look, className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={buttonClass(look, className)} {...props} />;
}

export function ButtonLink({ look, className, ...props }: ComponentProps<typeof Link> & { look?: ButtonLook }) {
  return <Link className={buttonClass(look, className)} {...props} />;
}

/**
 * Downloads are plain links: the server checks the role and logs the export.
 * Without the `download` attribute, a refused export shows its message as a page.
 */
export function DownloadLink({ look, className, ...props }: ComponentProps<'a'> & { look?: ButtonLook }) {
  return <a className={buttonClass(look, className)} {...props} />;
}

export const linkClass = 'underline decoration-edge underline-offset-4 hover:decoration-ink';

// --------------------------------------------------------------- layout ---

export function PageHeader({ title, back, children, actions }: { title: ReactNode; back?: { href: string; label: string }; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 md:mb-8">
      {back && (
        <Link href={back.href} className="mb-2 -ml-1 inline-flex min-h-8 items-center gap-1 text-muted hover:text-ink">
          <ChevronLeft size={18} aria-hidden /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <h1 className="font-serif text-[1.625rem] leading-tight text-balance break-words md:text-[2rem]">{title}</h1>
          {children && <div className="mt-2 text-muted">{children}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section className={cx('rounded-card border border-line bg-white', className)} {...props} />;
}

export function Section({ title, about, actions, children, className, id }: { title: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cx('scroll-mt-20', className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="max-w-2xl">
          <h2 className="text-lg leading-snug font-semibold">{title}</h2>
          {about && <p className="mt-0.5 text-muted">{about}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

// ------------------------------------------------------------- messages ---

export type Tone = 'info' | 'ok' | 'warn' | 'error';
const NOTICE: Record<Tone, { box: string; icon: ReactNode }> = {
  info: { box: 'border-line bg-sunk', icon: <Info size={20} className="text-muted" aria-hidden /> },
  ok: { box: 'border-ok/25 bg-ok-soft', icon: <CircleCheck size={20} className="text-ok" aria-hidden /> },
  warn: { box: 'border-warn/25 bg-warn-soft', icon: <AlertTriangle size={20} className="text-warn" aria-hidden /> },
  error: { box: 'border-danger/25 bg-danger-soft', icon: <CircleX size={20} className="text-danger" aria-hidden /> },
};

export function Notice({ tone = 'info', title, children, action, className, ...props }: { tone?: Tone; title?: ReactNode; action?: ReactNode } & Omit<ComponentProps<'div'>, 'title'>) {
  return (
    <div className={cx('flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border px-4 py-3', NOTICE[tone].box, className)} {...props}>
      <div className="flex min-w-0 flex-1 basis-72 gap-3">
        <span className="mt-0.5 shrink-0">{NOTICE[tone].icon}</span>
        <div className="min-w-0 break-words">
          {title && <p className="font-semibold">{title}</p>}
          {children}
        </div>
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-edge/60 px-6 py-12 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-balance text-muted">{children}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export type BadgeTone = 'plain' | 'ok' | 'warn' | 'danger' | 'brass' | 'dark';
const BADGES: Record<BadgeTone, string> = {
  plain: 'bg-sunk text-ink', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', danger: 'bg-danger-soft text-danger',
  brass: 'bg-brass-soft text-brass-ink', dark: 'bg-ink text-white',
};
export function Badge({ tone = 'plain', className, ...props }: ComponentProps<'span'> & { tone?: BadgeTone }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-sm leading-snug font-medium whitespace-nowrap', BADGES[tone], className)} {...props} />;
}

// --------------------------------------------------------------- tables ---

/**
 * Wide tables scroll sideways inside their own frame, never the page. The
 * wrapper is positioned so absolutely placed helpers inside it are clipped
 * with the rest, instead of widening the page.
 */
export function Table({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <div className="relative overflow-x-auto rounded-card border border-line bg-white" role="region" aria-label={label} tabIndex={0}>
      <table className={cx('w-full border-collapse text-left', className)}>{children}</table>
    </div>
  );
}
export const Th = ({ className, ...props }: ComponentProps<'th'>) => (
  <th scope="col" className={cx('border-b border-line px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted first:pl-4 last:pr-4', className)} {...props} />
);
export const Td = ({ className, ...props }: ComponentProps<'td'>) => (
  <td className={cx('border-b border-line px-3 py-3 align-top first:pl-4 last:pr-4 [tr:last-child>&]:border-b-0', className)} {...props} />
);

export function Pages({ page, pages, total, noun, hrefFor }: { page: number; pages: number; total: number; noun: string; hrefFor: (page: number) => string }) {
  if (pages <= 1) return null;
  const step = (to: number, label: string, icon: ReactNode) =>
    to < 1 || to > pages
      ? <span className={buttonClass('quiet', 'opacity-40')} aria-hidden>{icon}</span>
      : <ButtonLink look="quiet" href={hrefFor(to)} aria-label={label}>{icon}</ButtonLink>;
  return (
    <nav className="mt-4 flex items-center justify-between gap-4" aria-label="Pages">
      <p className="text-muted">Page {page} of {pages}, {total.toLocaleString('en-US')} {noun}</p>
      <div className="flex">{step(page - 1, 'Previous page', <ChevronLeft size={20} aria-hidden />)}{step(page + 1, 'Next page', <ChevronRight size={20} aria-hidden />)}</div>
    </nav>
  );
}

// -------------------------------------------------------------- numbers ---

export const num = (value: number) => value.toLocaleString('en-US');

export function Stat({ label, value, note, href }: { label: string; value: ReactNode; note?: ReactNode; href?: string }) {
  const body = (
    <>
      <dt className={cx('text-muted', href && 'underline decoration-line underline-offset-4 group-hover:decoration-ink')}>{label}</dt>
      <dd className="mt-1 font-serif text-3xl leading-none tabular-nums">{value}</dd>
      {note && <dd className="mt-1.5 text-sm text-muted">{note}</dd>}
    </>
  );
  return href ? <Link href={href} className="group block">{body}</Link> : <div>{body}</div>;
}

export type BarPart = { label: string; value: number; color: string };

/** One bar split by status, with the numbers in words for screen readers. */
export function SplitBar({ parts, total, className }: { parts: readonly BarPart[]; total: number; className?: string }) {
  const label = parts.filter((part) => part.value > 0).map((part) => `${part.label}: ${part.value}`).join(', ');
  return (
    <div role="img" aria-label={label || 'Nothing yet'} className={cx('flex h-2 gap-px overflow-hidden rounded-full bg-line', className)}>
      {total > 0 && parts.map((part) => part.value > 0 && <span key={part.label} className={part.color} style={{ width: `${(part.value / total) * 100}%` }} />)}
    </div>
  );
}

// ------------------------------------------------------------- filters ---

/** One choice out of a few, as links, so each view has its own address. */
export function Pills({ items, label, className }: { items: readonly { href: string; label: ReactNode; active: boolean; count?: number }[]; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={cx('flex flex-wrap gap-2', className)}>
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={cx('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 leading-tight', item.active ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-ink')}
        >
          {item.label}
          {item.count !== undefined && <span className={cx('tabular-nums', item.active ? 'text-white/70' : 'text-muted')}>{num(item.count)}</span>}
        </Link>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------ messages ---

/** A message the way it will look in WhatsApp. */
export function Bubble({ children, className, lang }: { children: ReactNode; className?: string; lang?: string }) {
  return <div lang={lang} className={cx('rounded-card rounded-tr-none bg-bubble px-3.5 py-2.5 break-words whitespace-pre-wrap', className)}>{children}</div>;
}
