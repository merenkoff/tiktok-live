// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The website's section on a product card (track ПШ, ПШ4-А, ПШ-Д15): a shop
// that sells online gets «На сайті» — «Не показувати на сайті» and the ticks
// «Новинка», «Хіт», «Рекомендуємо» — the ticks only for goods the till sells
// and the site shows, and never the café's six (a kitchen ticks those with the
// dish's facts). A tick left on goods taken off the site stays visible with a
// line saying nobody sees it, so it can always be taken off.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProductSide } from './ProductSide';

function fields(patch: Record<string, unknown> = {}) {
  return {
    name: 'Боді',
    sellable: true,
    menuHidden: false,
    onlineHidden: false,
    menuLabels: [] as string[],
    tillHome: false,
    fiscalRegister: 1,
    fiscalExcise: false,
    excisePerUnit: false,
    uktzed: '',
    tagIds: [] as number[],
    groupIds: [] as number[],
    ...patch,
  };
}

function draw(
  opts: {
    askOnlineHidden?: boolean;
    askSiteLabels?: boolean;
    value?: Record<string, unknown>;
    onPatch?: (p: unknown) => void;
  } = {}
) {
  render(
    <ProductSide
      value={fields(opts.value) as never}
      onPatch={opts.onPatch ?? (() => undefined)}
      askOnlineHidden={opts.askOnlineHidden ?? true}
      askSiteLabels={opts.askSiteLabels ?? true}
      flatTags={[]}
      groups={[]}
      showModifiers={false}
    />
  );
}

const ticks = () => screen.queryByRole('group', { name: 'Позначки' });

describe('ProductSide — «На сайті»', () => {
  it('puts «Не показувати на сайті» and the three ticks into their own section', () => {
    draw();
    const site = screen.getByTestId('product-site');
    expect(within(site).getByText('На сайті')).toBeInTheDocument();
    expect(within(site).getByText('Не показувати на сайті')).toBeInTheDocument();
    expect(within(site).getByRole('group', { name: 'Позначки' })).toBeInTheDocument();
    expect(within(site).getByTestId('menu-label-chip-new')).toBeInTheDocument();
    expect(within(site).getByTestId('menu-label-chip-hit')).toBeInTheDocument();
    expect(within(site).getByTestId('menu-label-chip-recommended')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-label-chip-spicy')).toBeNull();
  });

  it('says what each tick does, the storefront’s block named as the tick is', () => {
    draw();
    const site = screen.getByTestId('product-site');
    expect(site.textContent).toContain('«Рекомендуємо» — добірка на головній');
    expect(site.textContent).not.toContain('Вибране');
    expect(screen.queryByTestId('site-labels-unseen')).toBeNull();
  });

  it('ticks into the card’s draft', () => {
    const onPatch = vi.fn();
    draw({ onPatch, value: { menuLabels: ['new'] } });
    fireEvent.click(screen.getByTestId('menu-label-chip-recommended'));
    expect(onPatch).toHaveBeenCalledWith({ menuLabels: ['new', 'recommended'] });
  });

  it('draws no section where the store has no online store', () => {
    draw({ askOnlineHidden: false });
    expect(screen.queryByTestId('product-site')).toBeNull();
    expect(ticks()).toBeNull();
  });

  it('keeps «Не показувати на сайті» but asks no ticks where they are not offered (a café)', () => {
    draw({ askSiteLabels: false });
    expect(screen.getByTestId('product-site')).toBeInTheDocument();
    expect(ticks()).toBeNull();
  });

  it('asks no ticks for goods hidden from the site', () => {
    draw({ value: { onlineHidden: true } });
    expect(ticks()).toBeNull();
  });

  it('asks no ticks for what the till does not sell', () => {
    draw({ value: { sellable: false } });
    expect(ticks()).toBeNull();
  });

  it('keeps a tick on goods hidden from the site takeable off, saying nobody sees it', () => {
    const onPatch = vi.fn();
    draw({ onPatch, value: { onlineHidden: true, menuLabels: ['hit'] } });
    expect(ticks()).toBeInTheDocument();
    expect(screen.getByTestId('site-labels-unseen').textContent).toContain('не показується на сайті');
    fireEvent.click(screen.getByTestId('menu-label-chip-hit'));
    expect(onPatch).toHaveBeenCalledWith({ menuLabels: [] });
  });

  it('keeps a tick on goods the till no longer sells takeable off, saying why', () => {
    draw({ value: { sellable: false, menuLabels: ['recommended'] } });
    expect(ticks()).toBeInTheDocument();
    expect(screen.getByTestId('site-labels-unseen').textContent).toContain('не продається на касі');
  });

  it('ignores a café’s own label when deciding whether a hidden product carries a site tick', () => {
    draw({ value: { onlineHidden: true, menuLabels: ['spicy'] } });
    expect(ticks()).toBeNull();
  });
});
