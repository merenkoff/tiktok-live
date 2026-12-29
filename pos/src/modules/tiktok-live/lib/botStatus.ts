// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { LiveBotStatus } from '../types';

/** How the API runs the shop's bot (ЕФ9-Б), in words. */
export function botStatusText(status: LiveBotStatus): { text: string; tone: 'ok' | 'wait' | 'bad' | 'plain' } | null {
  switch (status.state) {
    case 'polling':
      return { text: `Бот працює постійно${status.username ? ` — @${status.username}` : ''}.`, tone: 'ok' };
    case 'starting':
      return { text: 'Бот запускається — за хвилину оновіть сторінку.', tone: 'wait' };
    case 'refused':
      return {
        text: `Telegram не прийняв токен${status.error ? `: ${status.error}` : ''}. Перевірте токен у @BotFather.`,
        tone: 'bad',
      };
    case 'off':
      return { text: 'На цьому сервері боти не запускаються.', tone: 'plain' };
    case 'none':
      return null;
  }
}
