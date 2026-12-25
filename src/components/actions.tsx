'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ComponentProps, type ReactNode } from 'react';
import type { ActionResult } from '@/lib/action-result';
import { Dialog } from './dialog';
import { call } from './form';
import { usePhoneStep, useToast } from './toast';
import { Button, buttonClass, type ButtonLook } from './ui';

/** A button that opens a dialog. The content gets a function to close it. */
export function DialogButton({ title, look, children, content, className }: { title: ReactNode; look?: ButtonLook; children: ReactNode; content: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look={look} className={className} onClick={() => setOpen(true)}>{children}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>{content(() => setOpen(false))}</Dialog>
    </>
  );
}

/** Runs a server action, then shows what happened. */
export function useRun() {
  const [pending, startTransition] = useTransition();
  const toast = useToast();
  const showPhoneStep = usePhoneStep();
  const router = useRouter();
  const run = <T,>(work: () => Promise<ActionResult<T>>, onDone?: (result: Extract<ActionResult<T>, { ok: true }>) => void) =>
    startTransition(async () => {
      const result = await call(work);
      if (!result.ok) return toast(result.message, true);
      if (result.message) toast(result.message);
      if (result.phoneStep?.length) showPhoneStep(result.phoneStep);
      onDone?.(result);
      if (result.href) router.push(result.href);
    });
  return { pending, run };
}

type Confirm = { title: string; body: ReactNode; button: string };

/** One click, one server action. With `confirm` it asks first. */
export function ActionButton<T>({ action, confirm, look, children, disabled, onDone, ...props }: Omit<ComponentProps<'button'>, 'onClick' | 'type'> & {
  action: () => Promise<ActionResult<T>>;
  confirm?: Confirm;
  look?: ButtonLook;
  onDone?: (result: Extract<ActionResult<T>, { ok: true }>) => void;
}) {
  const [asking, setAsking] = useState(false);
  const { pending, run } = useRun();
  const go = () =>
    run(action, (result) => {
      setAsking(false);
      onDone?.(result);
    });
  return (
    <>
      <button type="button" {...props} className={buttonClass(look, props.className)} disabled={disabled || pending} onClick={() => (confirm ? setAsking(true) : go())}>
        {children}
      </button>
      {confirm && (
        <Dialog open={asking} onClose={() => setAsking(false)} title={confirm.title}>
          <div className="space-y-3">{confirm.body}</div>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAsking(false)}>Go back</Button>
            <Button look={look === 'danger' ? 'danger' : 'primary'} onClick={go} disabled={pending}>{confirm.button}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
