'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTransition, type FormEvent, type ReactNode } from 'react';
import { controlClass } from './form';
import { buttonClass, cx } from './ui';

/** Filters live in the address, so a filtered list can be reloaded, shared and exported. */
export function Filters({ action, children, keep = {} }: { action: string; children: ReactNode; /** Values to carry along, such as the open tab. */ keep?: Record<string, string | undefined> }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) if (typeof value === 'string' && value.trim()) query.set(key, value.trim());
    startTransition(() => router.push(query.size ? `${action}?${query}` : action, { scroll: false }));
  }
  return (
    <form
      action={action}
      onSubmit={submit}
      onChange={(event) => event.target instanceof HTMLSelectElement && event.currentTarget.requestSubmit()}
      className="mb-4 flex flex-wrap items-center gap-2"
      aria-busy={pending}
      role="search"
    >
      {Object.entries(keep).map(([key, value]) => value && <input key={key} type="hidden" name={key} value={value} />)}
      {children}
    </form>
  );
}

export function SearchBox({ value, label, className }: { value: string; label: string; className?: string }) {
  return (
    <div className={cx('relative min-w-0 flex-1 basis-60', className)}>
      <input key={value} type="search" name="q" defaultValue={value} placeholder={label} aria-label={label} className={cx(controlClass, 'h-11 pr-12 md:h-10')} enterKeyHint="search" />
      <button type="submit" aria-label="Search" className={buttonClass('quiet', 'absolute inset-y-0 right-0 px-3')}><Search size={18} aria-hidden /></button>
    </div>
  );
}

export function FilterSelect({ name, value, label, options }: { name: string; value: string; label: string; options: readonly { value: string; label: string }[] }) {
  return (
    <select key={value} name={name} defaultValue={value} aria-label={label} className={cx(controlClass, 'h-11 w-auto max-w-full min-w-0 flex-1 md:h-10 md:flex-none', value && 'border-ink font-medium')}>
      <option value="">{label}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}
