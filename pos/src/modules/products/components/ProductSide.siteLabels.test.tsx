// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The website's ticks on a product card (track ПШ, ПШ4-А, ПШ-Д15): a shop that
// sells online sets «Новинка», «Хіт», «Рекомендуємо» beside «Не показувати на
// сайті» — only for goods the till sells and the site shows, and never the
// café's six (a kitchen ticks those with the dish's facts).

import { fireEvent, render, screen } from '@testing-library/react';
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

function draw(opts: { askSiteLabels?: boolean; value?: Record<string, unknown>; onPatch?: (p: unknown) => void } = {}) {
  render(
    <ProductSide
      value={fields(opts.value) as never}
      onPatch={opts.onPatch ?? (() => undefined)}
      askOnlineHidden
      askSiteLabels={opts.askSiteLabels ?? true}
      flatTags={[]}
      groups={[]}
      showModifiers={false}
    />
  );
}

describe('ProductSide — «Позначки на сайті»', () => {
  it('offers the three website ticks to a shop that sells online', () => {
    draw();
    expect(screen.getByRole('group', { name: 'Позначки на сайті' })).toBeInTheDocument();
    expect(screen.getByTestId('menu-label-chip-new')).toBeInTheDocument();
    expect(screen.getByTestId('menu-label-chip-recommended')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-label-chip-spicy')).toBeNull();
  });

  it('ticks into the card’s draft', () => {
    const onPatch = vi.fn();
    draw({ onPatch, value: { menuLabels: ['new'] } });
    fireEvent.click(screen.getByTestId('menu-label-chip-recommended'));
    expect(onPatch).toHaveBeenCalledWith({ menuLabels: ['new', 'recommended'] });
  });

  it('asks nothing where it is not offered', () => {
    draw({ askSiteLabels: false });
    expect(screen.queryByRole('group', { name: 'Позначки на сайті' })).toBeNull();
  });

  it('asks nothing for goods hidden from the site', () => {
    draw({ value: { onlineHidden: true } });
    expect(screen.queryByRole('group', { name: 'Позначки на сайті' })).toBeNull();
  });

  it('asks nothing for what the till does not sell', () => {
    draw({ value: { sellable: false } });
    expect(screen.queryByRole('group', { name: 'Позначки на сайті' })).toBeNull();
  });
});
