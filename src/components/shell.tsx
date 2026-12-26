'use client';

import { MessageCircle, 
  Ban, Bell, CalendarClock, House, Layers, LogOut, Megaphone, Menu, MessageSquareText, NotebookPen, Settings, ShoppingBag, Smartphone, UserRound, Users, History, X, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { signOut } from '@/app/(auth)/actions';
import { can, type Permission, type Role } from '@/lib/permissions';
import { useRun } from './actions';
import { cx } from './ui';

type Item = { href: string; label: string; icon: LucideIcon; permission?: Permission };

const DAILY: Item[] = [
  { href: '/', label: 'Today', icon: House },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/contacts', label: 'Customers', icon: Users },
  { href: '/logbook', label: 'Logbook', icon: NotebookPen },
  { href: '/inbox', label: 'Inbox', icon: MessageCircle as any },
  { href: '/follow-ups', label: 'Follow-ups', icon: CalendarClock },
];
const PREPARE: Item[] = [
  { href: '/segments', label: 'Segments', icon: Layers },
  { href: '/products', label: 'Products', icon: ShoppingBag },
  { href: '/messages', label: 'Messages', icon: MessageSquareText },
  { href: '/opt-outs', label: 'Opt-out list', icon: Ban },
];
const MANAGE: Item[] = [
  { href: '/whatsapp', label: 'WhatsApp', icon: Smartphone, permission: 'settings.manage' },
  { href: '/activity', label: 'Activity', icon: History, permission: 'activity.view' },
  { href: '/settings', label: 'Settings', icon: Settings, permission: 'settings.manage' },
];
const GROUPS = [DAILY, PREPARE, MANAGE];

export type ShellProps = { user: { name: string; role: Role }; unread: number; followUps: number; children: ReactNode };

export function Shell({ user, unread, followUps, children }: ShellProps) {
  const path = usePathname();
  const isActive = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
  const badge = (href: string) => (href === '/follow-ups' ? followUps : 0);
  // The send screen needs the space at the bottom for its own buttons.
  const sending = path.endsWith('/send');

  const list = (onPick?: () => void) => (
    <>
      {GROUPS.map((group, index) => {
        const items = group.filter((item) => !item.permission || can(user.role, item.permission));
        if (items.length === 0) return null;
        return (
          <ul key={index} className="border-t border-line py-3 first:border-t-0 first:pt-0">
            {items.map((item) => <NavItem key={item.href} item={item} active={isActive(item.href)} badge={badge(item.href)} onPick={onPick} />)}
          </ul>
        );
      })}
    </>
  );

  return (
    <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <a href="#content" className="sr-only z-50 bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>

      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-line px-3 pt-6 pb-3 lg:flex">
        <Logo className="mb-6 px-3" />
        <nav aria-label="Main" className="flex-1">{list()}</nav>
        <div className="border-t border-line pt-3">
          <NavItem as="div" item={{ href: '/reminders', label: 'Reminders', icon: Bell }} active={isActive('/reminders')} badge={unread} />
          <NavItem as="div" item={{ href: '/account', label: user.name, icon: UserRound }} active={isActive('/account')} badge={0} />
          <SignOut />
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-paper/95 px-4 lg:hidden">
        <Logo />
        <Link href="/reminders" aria-label={unread ? `Reminders, ${unread} new` : 'Reminders'} className="relative -mr-2 rounded-control p-2.5">
          <Bell size={22} aria-hidden />
          {unread > 0 && <span className="absolute top-2 right-2 size-2.5 rounded-full border-2 border-paper bg-danger" />}
        </Link>
      </header>

      <main id="content" tabIndex={-1} className={cx('mx-auto w-full max-w-6xl px-4 pt-6 outline-none md:px-8 md:pt-10 lg:pb-16', sending ? 'pb-8' : 'pb-28')}>
        {children}
      </main>

      {!sending && <BottomBar isActive={isActive} followUps={followUps} user={user}>{list}</BottomBar>}
    </div>
  );
}

const Logo = ({ className }: { className?: string }) => (
  <Link href="/" className={cx('font-logo text-[2rem] leading-none', className)} aria-label="Sinzo, go to Today">Sinzo</Link>
);

const Count = ({ value }: { value: number }) => (
  <span className="ml-auto rounded-full bg-ink px-2 text-sm leading-5 font-medium text-white tabular-nums">{value > 99 ? '99+' : value}</span>
);

function NavItem({ item, active, badge, onPick, as: Tag = 'li' }: { item: Item; active: boolean; badge: number; onPick?: () => void; as?: 'li' | 'div' }) {
  const Icon = item.icon;
  return (
    <Tag>
      <Link
        href={item.href}
        onClick={onPick}
        aria-current={active ? 'page' : undefined}
        className={cx('flex min-h-11 items-center gap-3 rounded-control px-3 lg:min-h-9', active ? 'bg-brass-soft font-semibold' : 'hover:bg-sunk')}
      >
        <Icon size={19} strokeWidth={active ? 2.1 : 1.6} className="shrink-0" aria-hidden />
        <span className="truncate">{item.label}</span>
        {badge > 0 && <Count value={badge} />}
      </Link>
    </Tag>
  );
}

function SignOut() {
  const { pending, run } = useRun();
  return (
    <button type="button" disabled={pending} onClick={() => run(signOut)} className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-muted hover:bg-sunk hover:text-ink lg:min-h-9">
      <LogOut size={19} strokeWidth={1.6} aria-hidden /> Sign out
    </button>
  );
}

function BottomBar({ isActive, followUps, user, children: list }: { isActive: (href: string) => boolean; followUps: number; user: ShellProps['user']; children: (onPick: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => setOpen(false);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);

  const shown = DAILY.slice(0, 4);
  const elsewhere = !shown.some((item) => isActive(item.href));
  const cell = (active: boolean) => cx('relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs', active ? 'font-semibold' : 'text-muted');
  return (
    <>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {shown.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={isActive(href) ? 'page' : undefined} className={cell(isActive(href))}>
            <Icon size={22} strokeWidth={isActive(href) ? 2.1 : 1.6} aria-hidden /> {label}
          </Link>
        ))}
        <button type="button" onClick={() => setOpen(true)} className={cell(elsewhere)} aria-label={followUps ? `More, ${followUps} follow-ups due` : 'More'}>
          <Menu size={22} strokeWidth={1.6} aria-hidden /> More
          {followUps > 0 && <span className="absolute top-2 left-1/2 ml-2 size-2.5 rounded-full border-2 border-white bg-danger" />}
        </button>
      </nav>
      <dialog ref={ref} onClose={close} aria-label="Menu" className="m-0 h-dvh max-h-none w-full max-w-none bg-paper p-4 text-ink lg:hidden">
        {open && (
          <>
            <div className="mb-3 flex items-center justify-between">
              <span className="font-logo text-[2rem] leading-none">Sinzo</span>
              <button type="button" onClick={close} aria-label="Close the menu" className="-mr-2 rounded-control p-2.5"><X size={24} aria-hidden /></button>
            </div>
            <nav aria-label="All pages">{list(close)}</nav>
            <div className="border-t border-line pt-3">
              <NavItem as="div" item={{ href: '/account', label: user.name, icon: UserRound }} active={isActive('/account')} badge={0} onPick={close} />
              <SignOut />
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
