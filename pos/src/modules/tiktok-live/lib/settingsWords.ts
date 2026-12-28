// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The broadcast's settings in words (ЕФ8, `components/BroadcastSettings.tsx`).

/** «30 хвилин», «2 години», «1 день» — the hold's length in words. */
export function holdChoiceText(minutes: number): string {
  if (minutes < 60) return `${minutes} хвилин`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (days === 1) return '1 день';
    return days >= 2 && days <= 4 ? `${days} дні` : `${days} днів`;
  }
  const hours = minutes / 60;
  if (hours === 1) return '1 година';
  if (hours >= 2 && hours <= 4) return `${hours} години`;
  return `${hours} годин`;
}

export function hoarderChoiceText(n: number): string {
  if (n === 0) return 'Ніколи — лише вручну';
  if (n === 1) return 'Після першої згорілої броні';
  return `Після ${n} згорілих броней`;
}
