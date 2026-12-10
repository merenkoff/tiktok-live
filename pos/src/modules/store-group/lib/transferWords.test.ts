// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  bodyKey,
  canApply,
  costText,
  countsText,
  directionText,
  draftBody,
  draftHint,
  draftQuantity,
  goodsName,
  matchText,
  reverseQuestion,
  reversedText,
  suggestText,
  thereText,
  type DraftLine,
} from './transferWords';
import { transferLine, transferSummary } from './transferFixtures';

const piece = (typed: string, extra: Partial<DraftLine> = {}): DraftLine => ({
  variant_id: 1,
  name: 'Сир',
  label: '',
  unit: 'шт',
  price_per: 1,
  on_hand: 10,
  reserved: 0,
  typed,
  ...extra,
});
const cheese = (typed: string, extra: Partial<DraftLine> = {}) => piece(typed, { unit: 'г', price_per: 1000, on_hand: 4500, ...extra });

describe('transferWords', () => {
  it('names a variant with its caption, or alone', () => {
    expect(goodsName({ name: 'Латте', label: 'M' })).toBe('Латте · M');
    expect(goodsName({ name: 'Борошно', label: '' })).toBe('Борошно');
  });

  it('reads the box in the unit it counts in and leaves whole base units', () => {
    expect(draftQuantity(piece(''))).toEqual({ base: null, problem: null });
    expect(draftQuantity(piece('3'))).toEqual({ base: 3, problem: null });
    expect(draftQuantity(piece('1,5')).problem).toBe('Кількість — ціле число');
    expect(draftQuantity(piece('0')).problem).toBe('Кількість — більше нуля');
    expect(draftQuantity(piece('abc')).problem).toBe('Кількість — число');
    // Kilograms for goods sold by weight, grams to the server.
    expect(draftQuantity(cheese('2,5'))).toEqual({ base: 2500, problem: null });
    expect(draftQuantity(cheese('1,0005')).problem).toBe('Не точніше за грам');
  });

  it('warns beside the box but never refuses — the server judges the shelf', () => {
    expect(draftHint(piece('12'), 12)).toBe('Є лише 10 шт');
    expect(draftHint(piece('9', { reserved: 2 }), 9)).toBe('2 шт відкладено (кошики, замовлення)');
    expect(draftHint(piece('8', { reserved: 2 }), 8)).toBeNull();
    expect(draftHint(cheese('5'), 5000)).toBe('Є лише 4,500 кг');
  });

  it('makes the request only when every line has a quantity, and links only its own lines', () => {
    expect(draftBody(9, [], {}, '')).toBeNull();
    expect(draftBody(9, [piece('2'), cheese('')], {}, '')).toBeNull();
    expect(draftBody(9, [piece('2'), cheese('0,25', { variant_id: 2 })], { 2: 'new', 7: 40 }, '  на вихідні ')).toEqual({
      to_store_id: 9,
      lines: [
        { variant_id: 1, quantity: 2 },
        { variant_id: 2, quantity: 250 },
      ],
      links: { 2: 'new' },
      note: 'на вихідні',
    });
  });

  it('keys the same request the same way, and another request another way', () => {
    const a = draftBody(9, [piece('2')], { 1: 40 }, '')!;
    const b = draftBody(9, [piece('2')], { 1: 40 }, '')!;
    expect(bodyKey(a)).toBe(bodyKey(b));
    expect(bodyKey(a)).not.toBe(bodyKey(draftBody(9, [piece('3')], { 1: 40 }, '')!));
    expect(bodyKey(a)).not.toBe(bodyKey(draftBody(9, [piece('2')], {}, '')!));
    expect(bodyKey(a)).not.toBe(bodyKey(draftBody(8, [piece('2')], { 1: 40 }, '')!));
  });

  it('says what each line becomes in the receiver', () => {
    expect(matchText(transferLine(), 'Кухня')).toBe('Прийде як «Сир · брусок», там є 2 шт');
    expect(matchText(transferLine({ matched_by: 'chosen' }), 'Кухня')).toBe('Прийде як «Сир · брусок», там є 2 шт — обрано вами');
    expect(matchText(transferLine({ matched_by: 'new', target: null }), 'Кухня')).toBe('У «Кухня» буде створено копію');
    expect(matchText(transferLine({ status: 'choose', matched_by: null, target: null }), 'Кухня')).toBeNull();
    expect(matchText(transferLine({ status: 'refuse' }), 'Кухня')).toBeNull();
    expect(suggestText({ ...transferLine().target!, by: 'sku' })).toBe('Схоже: «Сир · брусок» — той самий артикул');
    expect(thereText(null, 'Кухня')).toBe('у «Кухня» такого ще немає');
    expect(thereText(transferLine().target, 'Кухня')).toBe('у «Кухня»: «Сир · брусок»');
  });

  it('counts the lines in words and lets the move go only when every line has somewhere to go', () => {
    expect(countsText({ ok: 2, choose: 1, refuse: 1 })).toBe('2 підуть, 1 чекає вибору, 1 не можна перемістити');
    expect(countsText({ ok: 1, choose: 0, refuse: 0 })).toBe('1 піде');
    expect(countsText({ ok: 0, choose: 0, refuse: 0 })).toBe('Нічого не переміщується');
    expect(canApply({ ok: 2, choose: 0, refuse: 0 })).toBe(true);
    expect(canApply({ ok: 2, choose: 1, refuse: 0 })).toBe(false);
    expect(canApply({ ok: 2, choose: 0, refuse: 1 })).toBe(false);
    expect(canApply({ ok: 0, choose: 0, refuse: 0 })).toBe(false);
  });

  it('prices at the purchase price, saying what is not priced and never «0 ₴» for the unknown', () => {
    expect(costText(124000, 0, 3)).toMatch(/^1\s?240,00 ₴ за закупівельною ціною$/);
    expect(costText(5000, 1, 3)).toMatch(/без ціни — 1 товар$/);
    expect(costText(0, 2, 2)).toBe('Закупівельна ціна невідома');
  });

  it('says a transfer from this store’s side, and what undoing it does in both', () => {
    expect(directionText(transferSummary())).toBe('У «Кухня»');
    expect(directionText(transferSummary({ direction: 'in' }))).toBe('З «Парк»');
    expect(reverseQuestion(transferSummary())).toBe(
      'Скасувати ПМ-000003? Товар повернеться в «Парк», в обох магазинах з’являться документи скасування. ' +
        'Якщо в «Кухня» його вже продали чи списали, скасувати не вийде.'
    );
    expect(
      reversedText(transferSummary({ status: 'reversed', reversed_at: null, reversed_person_name: 'Марія', reversal: { id: 9, doc_number: 'ПМ-000004' } }))
    ).toBe('Скасовано — Марія (ПМ-000004)');
  });
});
