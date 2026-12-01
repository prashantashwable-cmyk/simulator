import { create } from 'zustand';
import { CheckCircle2, AlertCircle } from 'lucide-react';

interface ToastItem {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}

const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }));
let seq = 0;

export function toast(text: string, kind: 'ok' | 'error' = 'ok') {
  const id = ++seq;
  useToasts.setState((s) => ({ items: [...s.items, { id, text, kind }] }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((i) => i.id !== id) })), kind === 'error' ? 5000 : 2600);
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+72px)] z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} role="status" className="glass pointer-events-auto flex items-center gap-2 px-3 py-2 text-sm">
          {t.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 text-gold" /> : <AlertCircle className="h-4 w-4 text-neon" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
