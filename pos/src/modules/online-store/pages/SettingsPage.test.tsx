// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Інтернет-магазин»: the shop's settings and «Контакти й логотип» under ONE
// «Зберегти» that sends each changed part, says what is not saved, keeps the
// fields still while a save is on its way, and asks before the page is left.

import { Route, Routes } from 'react-router-dom';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: { posRequest: (...a: unknown[]) => posRequest(...a) },
    getMeta: async () => null,
  };
});

const { SettingsPage } = await import('./SettingsPage');

const SETTINGS = {
  enabled: true,
  title: null,
  texts: {},
  delivery_methods: ['np_warehouse'],
  payment_methods: ['cod_np'],
  prepay_details: null,
  hold_minutes: 1440,
  store_code: 'evelin',
};

const PROFILE = {
  available: true,
  kitchen: false,
  logo_url: null,
  address: null,
  phone: '+380 67 123 45 67',
  hours: { '1': { open: '10:00', close: '18:00' } },
  email: null,
  instagram: 'kids.shop',
  facebook: null,
  tiktok: null,
  google_url: null,
  telegram: null,
  viber: null,
};

type Handler = (method: string, path: string, body?: unknown) => unknown;

/**
 * What `GET /online-pay/settings` answers (ОП4-В): by default the module is not
 * connected (404), so the page shows no «Карткою на сайті».
 */
let cardView: unknown = null;
function cardAnswer(): unknown {
  if (cardView === null) throw { response: { status: 404, data: { error: 'Not found' } } };
  return cardView;
}

/** Answers the two reads; `onWrite` answers the writes (default: echo). */
function serve(onWrite?: Handler, profile: Record<string, unknown> = PROFILE) {
  posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'get' && path === '/online-store/settings') return SETTINGS;
    if (method === 'get' && path === '/store/profile') return profile;
    if (method === 'get' && path === '/online-pay/settings') return cardAnswer();
    if (onWrite) return onWrite(method, path, body);
    if (path === '/online-store/settings') return { ...SETTINGS, ...body };
    if (path === '/store/profile') return { ...profile, ...body };
    throw new Error(`unexpected ${method} ${path}`);
  });
}

function writes(path: string) {
  return posRequest.mock.calls.filter(([m, p]) => m !== 'get' && p === path);
}

async function openPage() {
  renderWithProviders(
    <Routes>
      <Route path="/admin/online-store" element={<SettingsPage />} />
      <Route path="/admin/delivery" element={<p>Сторінка доставки</p>} />
    </Routes>,
    { route: '/admin/online-store' }
  );
  await screen.findByLabelText('Telegram');
  await screen.findByText('Сайт приймає замовлення');
}

const saveButton = () => screen.getByRole('button', { name: 'Зберегти' });
const bar = () => screen.getByTestId('online-store-save-bar');

describe('«Інтернет-магазин» — one save for the settings and the contacts', () => {
  beforeEach(() => {
    posRequest.mockReset();
    cardView = null;
  });

  it('has one «Зберегти», which sends only the contacts that changed and shows the address the server built', async () => {
    serve((method, path, body) => {
      if (path === '/store/profile') return { ...PROFILE, ...(body as object), telegram: 'https://t.me/kids_shop_ua' };
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    expect(screen.getAllByRole('button', { name: /Зберегти/ })).toHaveLength(1);
    expect(saveButton()).toBeDisabled();
    expect(screen.getByTestId('contacts-footer')).toHaveTextContent('У підвалі сайту: Instagram');

    await userEvent.type(screen.getByLabelText('Telegram'), '@kids_shop_ua');
    await userEvent.type(screen.getByLabelText('TikTok'), 'kids.shop');
    expect(screen.getByTestId('contacts-footer')).toHaveTextContent('TikTok · Instagram · Telegram');
    expect(bar()).toHaveTextContent('Не збережено: контакти й логотип');
    await userEvent.click(saveButton());

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Збережено'));
    expect(writes('/store/profile')[0]?.[2]).toEqual({ tiktok: 'kids.shop', telegram: '@kids_shop_ua' });
    // The settings did not change, so they were not sent.
    expect(writes('/online-store/settings')).toHaveLength(0);
    expect(screen.getByLabelText('Telegram')).toHaveValue('https://t.me/kids_shop_ua');
    expect(saveButton()).toBeDisabled();
  });

  it('saves both parts with one press', async () => {
    serve();
    await openPage();
    await userEvent.type(screen.getByLabelText('Назва на сайті (порожньо — назва магазину)'), 'Evelin Kids');
    await userEvent.type(screen.getByLabelText('Instagram'), '_ua');
    expect(bar()).toHaveTextContent('Не збережено: налаштування сайту, контакти й логотип');
    await userEvent.click(saveButton());

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Збережено'));
    expect(writes('/online-store/settings')[0]?.[2]).toMatchObject({ title: 'Evelin Kids' });
    expect(writes('/store/profile')[0]?.[2]).toEqual({ instagram: 'kids.shop_ua' });
  });

  it('saves the settings even when the contacts are refused, and drops the refusal once the field changes', async () => {
    serve((method, path, body) => {
      if (path === '/online-store/settings') return { ...SETTINGS, ...(body as object) };
      throw { response: { status: 400, data: { error: 'Viber: вставте посилання-запрошення спільноти чи групи' } } };
    });
    await openPage();
    await userEvent.type(screen.getByLabelText('Назва на сайті (порожньо — назва магазину)'), 'Evelin Kids');
    await userEvent.type(screen.getByLabelText('Viber'), 'viber://chat');
    await userEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Viber: вставте посилання-запрошення');
    expect(writes('/online-store/settings')).toHaveLength(1);
    expect(bar()).toHaveTextContent('Не збережено: контакти й логотип');
    expect(bar()).not.toHaveTextContent('налаштування сайту');

    await userEvent.clear(screen.getByLabelText('Viber'));
    await userEvent.type(screen.getByLabelText('Viber'), 'https://vb.me/kidsshop');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps every field still while the save is on its way, so its answer replaces nothing typed', async () => {
    let answer: (view: unknown) => void = () => undefined;
    serve((_method, path, body) =>
      path === '/store/profile'
        ? new Promise((resolve) => {
            answer = () => resolve({ ...PROFILE, ...(body as object) });
          })
        : undefined
    );
    await openPage();
    await userEvent.type(screen.getByLabelText('TikTok'), 'kids.shop');
    await userEvent.click(saveButton());

    await waitFor(() => expect(screen.getByLabelText('Viber')).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Зберігаємо…' })).toBeDisabled();
    answer(null);
    await waitFor(() => expect(screen.getByLabelText('Viber')).toBeEnabled());
    expect(screen.getByLabelText('TikTok')).toHaveValue('kids.shop');
  });

  it('asks before leaving with unsaved contacts, and can save on the way out', async () => {
    serve();
    await openPage();
    await userEvent.type(screen.getByLabelText('Пошта'), 'shop@evelin.ua');
    await userEvent.click(screen.getByRole('link', { name: '«Доставка»' }));

    expect(await screen.findByTestId('online-store-leave')).toHaveTextContent('Не збережено: контакти й логотип.');
    await userEvent.click(screen.getByRole('button', { name: 'Залишитися' }));
    expect(screen.queryByTestId('online-store-leave')).toBeNull();
    expect(screen.getByLabelText('Пошта')).toHaveValue('shop@evelin.ua');

    await userEvent.click(screen.getByRole('link', { name: '«Доставка»' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Зберегти й піти' }));
    expect(await screen.findByText('Сторінка доставки')).toBeInTheDocument();
    expect(writes('/store/profile')[0]?.[2]).toEqual({ email: 'shop@evelin.ua' });
  });

  it('leaves without asking when nothing changed', async () => {
    serve();
    await openPage();
    await userEvent.click(screen.getByRole('link', { name: '«Доставка»' }));
    expect(await screen.findByText('Сторінка доставки')).toBeInTheDocument();
    expect(screen.queryByTestId('online-store-leave')).toBeNull();
  });

  it('leaves without saving when told so', async () => {
    serve();
    await openPage();
    await userEvent.type(screen.getByLabelText('Пошта'), 'shop@evelin.ua');
    await userEvent.click(screen.getByRole('link', { name: '«Доставка»' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Піти без збереження' }));
    expect(await screen.findByText('Сторінка доставки')).toBeInTheDocument();
    expect(writes('/store/profile')).toHaveLength(0);
  });

  it('lets the same file be picked again after it was refused (compressed under the same name)', async () => {
    serve((method, path) => {
      if (path === '/store/logo') return { url: '/pos-uploads/logo.png', filename: 'logo.png' };
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    const input = screen.getByTestId('contacts-logo-file') as HTMLInputElement;
    await userEvent.upload(input, new File([new Uint8Array(6 * 1024 * 1024)], 'logo.png', { type: 'image/png' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('5 МБ');
    expect(input.value).toBe('');

    await userEvent.upload(input, new File([new Uint8Array(1000)], 'logo.png', { type: 'image/png' }));
    await waitFor(() => expect(writes('/store/logo')).toHaveLength(1));
    expect(await screen.findByAltText('Логотип')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(bar()).toHaveTextContent('Не збережено: контакти й логотип');
  });

  it('takes no longer a phone than the server keeps', async () => {
    serve();
    await openPage();
    expect(screen.getByLabelText('Телефон')).toHaveAttribute('maxLength', '32');
  });

  it("says so, instead of the contacts, on a server that cannot keep a shop's profile yet", async () => {
    serve(undefined, { ...PROFILE, available: false });
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByText(/Сервер ще не вміє зберігати контакти/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Telegram')).toBeNull();
  });
});

const path = '/online-store/storefront';
const initial = { version: 2, timezone: 'Europe/Kyiv', storefront: { announcement: 'Було' } };
function supported(handle: Handler, tiktok: string | null = null) {
  posRequest.mockImplementation(async (method: string, url: string, body?: object) => {
    if (url === '/online-store/settings') return { ...SETTINGS, storefront_supported: true, ...body };
    if (url === '/store/profile' && method === 'get') return { ...PROFILE, tiktok };
    if (url === '/online-pay/settings' && method === 'get') return cardAnswer();
    return handle(method, url, body);
  });
}

describe('storefront in the shared save bar', () => {
  beforeEach(() => {
    posRequest.mockReset();
    cardView = null;
  });

  it('does not request content on a legacy host', async () => {
    serve();
    await openPage();
    expect(posRequest.mock.calls.some(([, url]) => url === path)).toBe(false);
  });

  it('keeps other parts usable after a failed read and retries without an empty editor', async () => {
    let fail = true;
    supported(() => {
      if (fail) throw new Error();
      return initial;
    });
    await openPage();
    await screen.findByText('Не вдалося прочитати вміст вітрини.');
    expect(screen.queryByLabelText('Текст оголошення')).toBeNull();
    await userEvent.click(screen.getByLabelText('Сайт приймає замовлення'));
    await userEvent.click(saveButton());
    expect(writes('/online-store/settings')).toHaveLength(1);
    fail = false;
    await userEvent.click(screen.getByText('Повторити'));
    expect(await screen.findByLabelText('Текст оголошення')).toHaveValue('Було');
  });

  it('keeps saved content after a profile failure and stays on the page', async () => {
    supported((method, url) => {
      if (url === '/store/profile') throw { response: { status: 400, data: { error: 'Перевірте пошту' } } };
      return method === 'get' ? initial : { ...initial, version: 3, storefront: {} };
    });
    await openPage();
    await userEvent.click(await screen.findByText('Оголошення'));
    await userEvent.clear(screen.getByLabelText('Текст оголошення'));
    await userEvent.type(screen.getByLabelText('Пошта'), 'bad');
    await userEvent.click(screen.getByRole('link', { name: '«Доставка»' }));
    await userEvent.click(await screen.findByText('Зберегти й піти'));
    await waitFor(() => expect(bar()).toHaveTextContent('Не збережено: контакти й логотип'));
    expect(bar()).not.toHaveTextContent('вміст вітрини');
    expect(writes(path)[0][2]).toEqual({ version: 2, changes: { announcement: null } });
    expect(screen.queryByText('Сторінка доставки')).toBeNull();
  });

  it('uses the confirmed TikTok handle on the saved side of a conflict after a failed profile write', async () => {
    supported((method, url) => {
      if (url === '/store/profile') throw { response: { status: 400, data: { error: 'Перевірте пошту' } } };
      if (method === 'get') return initial;
      const current = { ...initial, version: 3, storefront: { live: { backups: ['other'] } } };
      throw { response: { status: 409, data: { code: 'storefront_changed', current } } };
    }, 'saved_shop');
    await openPage();
    await userEvent.clear(screen.getByLabelText('TikTok'));
    await userEvent.type(screen.getByLabelText('TikTok'), 'draft_shop');
    await userEvent.click(await screen.findByText('Ефіри'));
    await userEvent.type(screen.getByLabelText('Резервний нік 1'), 'backup');
    await userEvent.click(saveButton());

    await screen.findByText('Порівняйте зміни');
    expect(bar()).toHaveTextContent('Перевірте пошту');
    expect(screen.getByText('Збережено').parentElement).toHaveTextContent('https://www.tiktok.com/@saved_shop/live');
    expect(screen.getByText('Ваш варіант').parentElement).toHaveTextContent('https://www.tiktok.com/@draft_shop/live');
  });

  it('opens the first invalid field and requires a choice after removing the selected backup', async () => {
    supported(() => ({ ...initial, storefront: { live: { backups: ['alt'], selected: 'alt' } } }));
    await openPage();
    await userEvent.click(await screen.findByText('Ефіри'));
    await userEvent.clear(screen.getByLabelText('Резервний нік 1'));
    await userEvent.click(screen.getByText(/Ефіри/, { selector: 'summary' }));
    await userEvent.click(saveButton());
    expect(screen.getByLabelText('Куди веде кнопка ефіру')).toHaveFocus();
    expect(writes(path)).toHaveLength(0);
    await userEvent.selectOptions(screen.getByLabelText('Куди веде кнопка ефіру'), '');
    await userEvent.type(screen.getByLabelText('TikTok'), 'new_shop');
    expect(screen.getByText('З контактів: @new_shop')).toBeInTheDocument();
    await userEvent.click(saveButton());
    await waitFor(() => expect(writes(path)[0]?.[2]).toEqual({ version: 2, changes: { live: null } }));
  });

  it('opens the refused field and clears the server hint when corrected', async () => {
    supported((method) => {
      if (method === 'get') return initial;
      throw { response: { status: 400, data: { field: 'announcement', error: 'Уточніть оголошення' } } };
    });
    await openPage();
    await userEvent.click(await screen.findByText('Оголошення'));
    const field = screen.getByLabelText('Текст оголошення');
    await userEvent.type(field, '!');
    await userEvent.click(saveButton());
    await waitFor(() => expect(field).toHaveFocus());
    expect(field.closest('label')).toHaveTextContent('Уточніть оголошення');
    await userEvent.clear(field);
    expect(field.closest('label')).not.toHaveTextContent('Уточніть оголошення');
  });

  it.each(['saved', 'conflict', 'offline'])(
    'reads after a lost response (%s) without replaying a stale PATCH',
    async (outcome) => {
      let reads = 0;
      supported((method) => {
        if (method === 'patch') throw new Error('timeout');
        if (++reads === 1) return initial;
        if (outcome === 'offline' && reads === 2) throw new Error();
        return { ...initial, version: 3, storefront: outcome === 'conflict' ? { announcement: 'Чуже' } : {} };
      });
      await openPage();
      await userEvent.click(await screen.findByText('Оголошення'));
      await userEvent.clear(screen.getByLabelText('Текст оголошення'));
      await userEvent.click(saveButton());
      if (outcome === 'offline') {
        await screen.findByText(/Не вдалося перевірити запис/);
        await userEvent.click(saveButton());
      }
      if (outcome === 'conflict') {
        await userEvent.click(await screen.findByText('Взяти збережене'));
        expect(screen.getByLabelText('Текст оголошення')).toHaveValue('Чуже');
      }
      await waitFor(() => expect(saveButton()).toBeDisabled());
      expect(writes(path)).toHaveLength(1);
      expect(reads).toBe(outcome === 'offline' ? 3 : 2);
    }
  );
});

describe('«Карткою на сайті» (ОП4-В)', () => {
  beforeEach(() => {
    posRequest.mockReset();
    cardView = null;
  });

  it('is not offered without the «Оплата карткою на сайті» module', async () => {
    serve();
    await openPage();
    expect(screen.queryByTestId('online-store-card-online')).not.toBeInTheDocument();
  });

  it('with the module ready, is ticked and saved with the other ways to pay', async () => {
    cardView = { ready: true, blocked: null };
    serve();
    await openPage();
    const box = await screen.findByLabelText('Карткою на сайті');
    expect(screen.queryByTestId('online-store-card-online-off')).not.toBeInTheDocument();
    await userEvent.click(box);
    await userEvent.click(saveButton());
    await waitFor(() => expect(writes('/online-store/settings')).toHaveLength(1));
    expect(writes('/online-store/settings')[0][2]).toMatchObject({ payment_methods: ['cod_np', 'card_online'] });
  });

  it('says why it is not offered yet, links to its page, and shows the server’s refusal as it is', async () => {
    cardView = { ready: false, blocked: { code: 'second_register', text: 'Оплата карткою не працює з другою касою.' } };
    serve((method, path) => {
      if (path === '/online-store/settings') {
        throw { response: { status: 400, data: { error: 'Оплата карткою не працює з другою касою.' } } };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    const off = await screen.findByTestId('online-store-card-online-off');
    expect(off).toHaveTextContent('Спершу підключіть оплату: Оплата карткою не працює з другою касою.');
    expect(screen.getByRole('link', { name: '«Оплата карткою»' })).toHaveAttribute('href', '/admin/online-pay');
    await userEvent.click(screen.getByLabelText('Карткою на сайті'));
    expect(off).toHaveTextContent('Зараз не пропонується покупцям');
    await userEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Оплата карткою не працює з другою касою.');
  });

  it('on test keys can be ticked, but says that buyers do not see it', async () => {
    cardView = { ready: true, testing: true, blocked: null };
    serve();
    await openPage();
    const off = await screen.findByTestId('online-store-card-online-off');
    expect(off).toHaveTextContent('Зараз не пропонується покупцям: ключі LiqPay тестові');
    await userEvent.click(screen.getByLabelText('Карткою на сайті'));
    expect(off).toHaveTextContent('Зараз не пропонується покупцям: ключі LiqPay тестові');
    expect(screen.getByRole('link', { name: '«Оплата карткою»' })).toBeInTheDocument();
  });

  it('keeps an already chosen card payment visible when the module is gone, saying buyers do not see it', async () => {
    serve();
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/online-store/settings') return { ...SETTINGS, payment_methods: ['cod_np', 'card_online'] };
      if (method === 'get' && path === '/store/profile') return PROFILE;
      if (method === 'get' && path === '/online-pay/settings') return cardAnswer();
      if (path === '/online-store/settings') return { ...SETTINGS, ...body };
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    expect(await screen.findByLabelText('Карткою на сайті')).toBeChecked();
    expect(screen.getByTestId('online-store-card-online-off')).toHaveTextContent(
      'Зараз не пропонується покупцям: модуль «Оплата карткою на сайті» не підключено.'
    );
    expect(screen.queryByRole('link', { name: '«Оплата карткою»' })).not.toBeInTheDocument();
  });

  it('asks for another way to pay besides the card, and no transfer details for it', async () => {
    cardView = { ready: true, blocked: null };
    serve();
    await openPage();
    await userEvent.click(await screen.findByLabelText('Карткою на сайті'));
    expect(screen.queryByText(/Реквізити для переказу/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Накладений платіж (Нова Пошта)'));
    expect(screen.getByText(/Залиште ще один спосіб оплати, крім картки на сайті/)).toBeInTheDocument();
  });
});
