'use client';

import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './dialog';
import { buttonClass, cx } from './ui';

type Toast = { id: number; text: string; bad: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {});

const PhoneStepContext = createContext<(lists: string[]) => void>(() => {});

/** Short confirmations that stay visible when the page changes. */
export const useToast = () => useContext(ToastContext);
/** Asks to finish an opt-out on the phone, which this app cannot do. */
export const usePhoneStep = () => useContext(PhoneStepContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lists, setLists] = useState<string[]>([]);
  const nextId = useRef(0);
  const close = useCallback((id: number) => setToasts((all) => all.filter((toast) => toast.id !== id)), []);
  const show = useCallback((text: string, bad = false) => {
    const id = (nextId.current += 1);
    setToasts((all) => [...all.slice(-2), { id, text, bad }]);
    // Problems stay until they are read.
    if (!bad) setTimeout(() => close(id), Math.max(4000, text.length * 70));
  }, [close]);

  return (
    <ToastContext value={show}>
      <PhoneStepContext value={setLists}>{children}</PhoneStepContext>
      <Dialog open={lists.length > 0} onClose={() => setLists([])} title="One more step on your phone">
        <p>They are off every list in this app. These broadcast lists in WhatsApp still include them, so they would get your next broadcast:</p>
        <ul className="my-3 list-disc space-y-1 pl-5 font-medium">{lists.map((list) => <li key={list}>{list}</li>)}</ul>
        <p>Open each list on your main phone and take them out. WhatsApp also asks businesses to delete people from their contacts when they want that.</p>
        <button type="button" className={buttonClass('primary', 'mt-5 w-full')} onClick={() => setLists([])}>Got it</button>
      </Dialog>
      <div className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 lg:bottom-6">
        <div role="status" className="contents">{toasts.filter((toast) => !toast.bad).map((toast) => <Item key={toast.id} toast={toast} onClose={close} />)}</div>
        <div role="alert" className="contents">{toasts.filter((toast) => toast.bad).map((toast) => <Item key={toast.id} toast={toast} onClose={close} />)}</div>
      </div>
    </ToastContext>
  );
}

function Item({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  return (
    <div className={cx('pointer-events-auto flex max-w-lg items-start gap-3 rounded-card py-3 pr-2 pl-4 text-white shadow-lg', toast.bad ? 'bg-danger' : 'bg-ink')}>
      <p className="py-0.5">{toast.text}</p>
      <button type="button" onClick={() => onClose(toast.id)} aria-label="Close" className="rounded-control p-1.5 hover:bg-white/15 focus-visible:outline-white"><X size={18} aria-hidden /></button>
    </div>
  );
}
