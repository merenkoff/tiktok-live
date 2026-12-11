// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { Repeat } from '@pos/platform/ui';
import { TYPE_GLYPH, TYPE_LABEL, isTransferDocument } from './documents';

describe('stock document words', () => {
  it('names both halves of a store group’s transfer (СК6), which way from this store', () => {
    expect(TYPE_LABEL.transfer_out).toBe('Переміщення: відправлено');
    expect(TYPE_LABEL.transfer_in).toBe('Переміщення: отримано');
    expect(TYPE_GLYPH.transfer_out).toBe(Repeat);
    expect(TYPE_GLYPH.transfer_in).toBe(Repeat);
  });

  it('tells a transfer’s half from every other document', () => {
    expect(isTransferDocument('transfer_out')).toBe(true);
    expect(isTransferDocument('transfer_in')).toBe(true);
    for (const type of ['receipt', 'writeoff', 'inventory', 'adjustment', 'production']) expect(isTransferDocument(type)).toBe(false);
  });
});
