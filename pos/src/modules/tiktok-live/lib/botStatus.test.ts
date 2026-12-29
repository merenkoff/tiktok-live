// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { botStatusText } from './botStatus';

describe('botStatusText (ЕФ9-Б)', () => {
  it('says how the bot runs', () => {
    expect(botStatusText({ state: 'polling', username: 'evelin_bot', error: null })).toEqual({
      text: 'Бот працює постійно — @evelin_bot.',
      tone: 'ok',
    });
    expect(botStatusText({ state: 'refused', username: null, error: 'Unauthorized' })?.text).toBe(
      'Telegram не прийняв токен: Unauthorized. Перевірте токен у @BotFather.'
    );
    expect(botStatusText({ state: 'starting', username: null, error: null })?.tone).toBe('wait');
    expect(botStatusText({ state: 'none', username: null, error: null })).toBeNull();
  });
});
