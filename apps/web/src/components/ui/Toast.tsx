"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

type Tone = "info" | "success" | "error";
type ToastItem = { id: number; message: string; tone: Tone };

type ToastApi = { show: (message: string, tone?: Tone) => void };

const ToastContext = createContext<ToastApi | null>(null);

const toneClass: Record<Tone, string> = {
  info: "bg-ink",
  success: "bg-success",
  error: "bg-danger",
};

const SHOW_FOR_MS = 6000;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (message: string, tone: Tone = "info") => {
      const id = nextId.current++;
      setItems((current) => [...current, { id, message, tone }]);
      window.setTimeout(() => dismiss(id), SHOW_FOR_MS);
    },
    [dismiss],
  );

  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="status"
        data-toasts
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 max-lg:pb-[calc(var(--shell-tabbar)+0.5rem)]"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={`rise-in pointer-events-auto flex w-full max-w-narrow items-center gap-2 rounded-control py-1 pr-1 pl-4 text-small text-on-accent shadow-toast ${toneClass[item.tone]}`}
          >
            <span className="flex-1 py-2">{item.message}</span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="min-h-touch min-w-touch rounded-control text-on-accent"
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast needs a ToastProvider above it.");
  return api;
}
