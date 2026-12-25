'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useId, useState, useTransition, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import type { ActionResult } from '@/lib/action-result';
import { usePhoneStep, useToast } from './toast';
import { buttonClass, cx, Notice, type ButtonLook } from './ui';

type FormState = { errors: Record<string, string>; pending: boolean };
const FormContext = createContext<FormState>({ errors: {}, pending: false });

const OFFLINE: ActionResult<never> = { ok: false, message: 'The app could not be reached. Check your connection and try again.' };

/** Calls a server action and turns a lost connection into a normal error. */
export async function call<T>(work: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await work();
  } catch {
    return OFFLINE;
  }
}

/**
 * A form that keeps what was typed when something is wrong, puts messages next
 * to their fields, and confirms success with a short note.
 */
export function ActionForm<T = undefined>({ action, children, onDone, clearAfter, className }: {
  action: (data: FormData) => Promise<ActionResult<T>>;
  children: ReactNode;
  onDone?: (result: Extract<ActionResult<T>, { ok: true }>) => void;
  /** Empties the form after saving, for adding several things in a row. */
  clearAfter?: boolean;
  className?: string;
}) {
  const [failure, setFailure] = useState<Extract<ActionResult<T>, { ok: false }> | null>(null);
  const [pending, startTransition] = useTransition();
  const toast = useToast();
  const showPhoneStep = usePhoneStep();
  const router = useRouter();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(async () => {
      const result = await call(() => action(data));
      if (!result.ok) {
        setFailure(result);
        const field = Object.keys(result.fields ?? {})[0];
        const input = field ? form.elements.namedItem(field) : null;
        if (input instanceof HTMLElement) input.focus();
        return;
      }
      setFailure(null);
      if (clearAfter) form.reset();
      if (result.message) toast(result.message);
      if (result.phoneStep?.length) showPhoneStep(result.phoneStep);
      onDone?.(result);
      if (result.href) router.push(result.href);
    });
  }

  const errors = failure?.fields ?? {};
  // Without this, a message for a field that is not on the page would be lost.
  const general = failure && (Object.keys(errors).length === 0 || Object.values(errors).every((text) => text !== failure.message)) ? failure.message : null;
  return (
    <FormContext value={{ errors, pending }}>
      <form method="post" onSubmit={submit} className={className} aria-busy={pending} noValidate>
        {children}
        {general && <Notice tone="error" role="alert" className="mt-4">{general}</Notice>}
      </form>
    </FormContext>
  );
}

export function SubmitButton({ look = 'primary', children, busy, className, disabled, ...props }: ComponentProps<'button'> & { look?: ButtonLook; /** Shown while saving. */ busy?: string }) {
  const { pending } = useContext(FormContext);
  return (
    <button type="submit" className={buttonClass(look, className)} disabled={pending || disabled} {...props}>
      {pending && busy ? busy : children}
    </button>
  );
}

// --------------------------------------------------------------- fields ---

export const controlClass = 'w-full rounded-control border border-edge bg-white px-3 aria-invalid:border-danger disabled:bg-sunk';

type FieldProps = { label: ReactNode; name: string; hint?: ReactNode; optional?: boolean; className?: string };

function useField(name: string, hint: ReactNode) {
  const id = useId();
  const error = useContext(FormContext).errors[name];
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return { id, error, control: { id, name, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy } as const };
}

function Shell({ id, label, hint, error, optional, className, children }: { id: string; label: ReactNode; hint?: ReactNode; error?: string; optional?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block font-medium">{label}{optional && <span className="font-normal text-muted"> (optional)</span>}</label>
      {children}
      {error && <p id={`${id}-error`} className="mt-1 text-danger">{error}</p>}
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function TextField({ label, name, hint, optional, className, ...props }: FieldProps & Omit<ComponentProps<'input'>, 'name' | 'className'>) {
  const { id, error, control } = useField(name, hint);
  return (
    <Shell {...{ id, label, hint, error, optional, className }}>
      <input {...props} {...control} className={cx(controlClass, 'h-11 md:h-10')} />
    </Shell>
  );
}

export function AreaField({ label, name, hint, optional, className, rows = 3, ...props }: FieldProps & Omit<ComponentProps<'textarea'>, 'name' | 'className'>) {
  const { id, error, control } = useField(name, hint);
  return (
    <Shell {...{ id, label, hint, error, optional, className }}>
      <textarea rows={rows} {...props} {...control} className={cx(controlClass, 'block py-2')} />
    </Shell>
  );
}

export function SelectField({ label, name, hint, optional, className, children, ...props }: FieldProps & Omit<ComponentProps<'select'>, 'name' | 'className'>) {
  const { id, error, control } = useField(name, hint);
  return (
    <Shell {...{ id, label, hint, error, optional, className }}>
      <select {...props} {...control} className={cx(controlClass, 'h-11 md:h-10')}>{children}</select>
    </Shell>
  );
}

export function CheckField({ label, name, hint, className, ...props }: FieldProps & Omit<ComponentProps<'input'>, 'name' | 'className' | 'type'>) {
  const { id, error, control } = useField(name, hint);
  return (
    <div className={className}>
      <label htmlFor={id} className="flex min-h-8 cursor-pointer items-start gap-3">
        <input type="checkbox" {...props} {...control} className="mt-[0.1875rem]" />
        <span>{label}</span>
      </label>
      {error && <p id={`${id}-error`} className="ml-[1.875rem] text-danger">{error}</p>}
      {hint && <p id={`${id}-hint`} className="ml-[1.875rem] text-sm text-muted">{hint}</p>}
    </div>
  );
}
