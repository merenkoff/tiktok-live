// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The desk's sound (ЕФ3, §6.1): one short tone for a claim that holds goods or
// queues, a lower double one for a claim the desk must act on. Only for a
// claim the desk has not seen yet — never for the first read — and behind a
// switch kept on this device.
//
// Web Audio, nothing downloaded: a module bundle carries no sound files, and
// the browser lets it play only after the page was touched, which the host's
// «Старт» or any tap is.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DeskArrival } from './useLiveDesk';

const KEY = 'tiktok-live:sound';

function readOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

type AudioCtor = typeof AudioContext;

function tone(ctx: AudioContext, frequency: number, at: number, length = 0.12): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.25, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

export function useDeskChime(arrival: DeskArrival | null) {
  const [on, setOn] = useState(readOn);
  const ctxRef = useRef<AudioContext | null>(null);
  const heardRef = useRef(arrival?.seq ?? 0);

  const play = useCallback((urgent: boolean) => {
    const Ctor = (globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }).AudioContext ??
      (globalThis as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return;
    try {
      ctxRef.current ??= new Ctor();
      const ctx = ctxRef.current;
      const now = ctx.currentTime;
      if (urgent) {
        tone(ctx, 520, now);
        tone(ctx, 390, now + 0.16);
      } else {
        tone(ctx, 880, now, 0.15);
      }
    } catch {
      /* no sound is never a reason to fail the desk */
    }
  }, []);

  useEffect(() => {
    if (!arrival || arrival.seq === heardRef.current) return;
    heardRef.current = arrival.seq;
    if (on) play(arrival.urgent);
  }, [arrival, on, play]);

  const toggle = useCallback(() => {
    const next = !on;
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? 'on' : 'off');
    } catch {
      /* the switch lives as long as the page */
    }
    if (next) play(false); // the tap that switched it on is what lets the browser play
  }, [on, play]);

  return { on, toggle };
}
