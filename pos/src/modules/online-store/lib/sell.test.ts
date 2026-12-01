// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { classifySellError } from './sell';

const answer = (status: number, data: unknown) => ({ response: { status, data } });

describe('classifySellError', () => {
  it('reads no answer as «try again with the same key»', () => {
    expect(classifySellError(new Error('timeout')).kind).toBe('no_answer');
  });

  it('keeps a receipt the provider has not confirmed as a success with a warning', () => {
    const kept = classifySellError(
      answer(502, { error: 'fiscal_failed', message: 'ПРРО не відповів.', sale_voided: false, sale_kept: true, sale_id: 41 })
    );
    expect(kept).toEqual({ kind: 'kept', saleId: 41, message: expect.stringContaining('ПРРО не відповів.') });
  });

  it('says a voided sale left the order unsold', () => {
    const voided = classifySellError(answer(502, { error: 'fiscal_failed', message: 'Ключ недійсний.', sale_voided: true }));
    expect(voided.kind).toBe('voided');
    expect(voided.message).toContain('замовлення лишилося непроданим');
  });

  it('passes the server’s own words for a refusal through', () => {
    expect(classifySellError(answer(409, { error: 'Замовлення вже продано.', code: 'sold' }))).toEqual({
      kind: 'refused',
      message: 'Замовлення вже продано.',
    });
    expect(classifySellError(answer(503, { error: 'fiscal_unavailable', message: 'Немає звʼязку з ПРРО' })).message).toBe(
      'Немає звʼязку з ПРРО'
    );
  });
});
