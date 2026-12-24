import { useEffect, useRef } from 'react';

type BackHandler = () => boolean | void;

interface BackHandlerEntry {
  id: number;
  handler: BackHandler;
}

const stack: BackHandlerEntry[] = [];
let nextId = 1;

declare global {
  interface Window {
    __rollcallHandleBack?: () => boolean;
  }
}

/**
 * Invoke the topmost registered Back handler (LIFO).
 * Returns true if the Back press was handled inside RollCall, false if the OS may exit.
 */
export function dispatchBackNavigation(): boolean {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const result = stack[i].handler();
    if (result !== false) {
      return true;
    }
  }
  return false;
}

function syncGlobalBridge(): void {
  if (typeof window !== 'undefined') {
    window.__rollcallHandleBack = dispatchBackNavigation;
  }
}

export function registerBackHandler(handler: BackHandler): () => void {
  syncGlobalBridge();
  const entry: BackHandlerEntry = { id: nextId++, handler };
  stack.push(entry);
  return () => {
    const idx = stack.findIndex((item) => item.id === entry.id);
    if (idx !== -1) {
      stack.splice(idx, 1);
    }
  };
}

/**
 * Register a Back handler while `active` is true.
 * Handlers mounted or activated later (e.g., dialogs/modals) run before earlier ones (screens).
 */
export function useBackHandler(active: boolean, handler: BackHandler): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) return;
    return registerBackHandler(() => handlerRef.current());
  }, [active]);
}
