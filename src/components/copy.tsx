'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from './toast';
import { buttonClass, type ButtonLook } from './ui';

/** Puts text on the clipboard. Older browsers and frames without permission get the fallback. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position:fixed;top:0;opacity:0';
    // Inside an open dialog, everything outside it cannot be focused.
    const place = document.querySelector('dialog[open]') ?? document.body;
    place.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  }
}

export function CopyButton({ text, children, look, className, onCopied, label }: {
  text: string;
  children?: ReactNode;
  look?: ButtonLook;
  className?: string;
  onCopied?: () => void;
  /** For icon-only buttons. */
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toast = useToast();
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    if (!(await copyText(text))) return toast('Copying is blocked here. Select the text and copy it by hand.', true);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2500);
    onCopied?.();
  }

  const Icon = copied ? Check : Copy;
  return (
    <button type="button" onClick={copy} className={buttonClass(look, className)} aria-label={label ? (copied ? 'Copied' : label) : undefined}>
      <Icon size={18} aria-hidden /> {children && (copied ? 'Copied' : children)}
      <span role="status" className="sr-only">{copied ? 'Copied' : ''}</span>
    </button>
  );
}
