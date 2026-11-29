// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Збережено» that outlives the page it was said on.
//
// The super admin used to answer every write with a line of green text beside
// the button — gone the moment the operator moved on, and never seen at all
// when the write ended with a navigation. A toast is said once, at the foot of
// the window, whatever page is under it; one with an action («Скасувати») is
// the undo that replaces an «are you sure?» for anything reversible.

import { create } from 'zustand';

export interface ToastItem {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  action?: { label: string; run: () => void };
}

interface ToastState {
  items: ToastItem[];
  push: (item: Omit<ToastItem, 'id'>) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

/** At most this many on screen: the oldest gives way. */
export const TOAST_LIMIT = 3;
export const TOAST_MS = 5000;
/** An error stays longer — it is the one the operator must read. */
export const TOAST_ERROR_MS = 9000;

export const useToasts = create<ToastState>((set) => ({
  items: [],
  push: (item) => {
    const id = nextId++;
    set((s) => ({ items: [...s.items, { ...item, id }].slice(-TOAST_LIMIT) }));
    return id;
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

/** Say it. Callable from anywhere — a handler, a store, after a navigation. */
export function toast(text: string, opts: { tone?: ToastItem['tone']; action?: ToastItem['action'] } = {}): number {
  return useToasts.getState().push({ text, tone: opts.tone ?? 'ok', action: opts.action });
}

/** For tests: an empty tray between cases. */
export function clearToasts(): void {
  useToasts.setState({ items: [] });
}
