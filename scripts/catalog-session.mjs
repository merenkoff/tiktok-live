// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ── API ─────────────────────────────────────────────────────────────────

export function client({ api, token }) {
  return async function call(method, route, json) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${api}/api/pos${route}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    const body = await res.text();
    let data;
    try {
      data = body ? JSON.parse(body) : null;
    } catch {
      data = { raw: body.slice(0, 200) };
    }
    if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${data?.error ?? data?.raw ?? ''}`.trim());
    return data;
  };
}

/** A secret from the terminal, not echoed, so it never lands in the shell's history. */
async function askHidden(prompt) {
  if (!process.stdin.isTTY) throw new Error(`${prompt}: немає термінала — задайте його змінною оточення`);
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          process.stdin.setRawMode(false);
          reject(new Error('перервано'));
          return;
        }
        if (ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

export async function login(api, store) {
  const asOwner = process.env.POS_LOGIN;
  const res = asOwner
    ? await fetch(`${api}/api/pos/auth/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: asOwner, password: process.env.POS_PASSWORD || (await askHidden('Пароль власника: ')), store_slug: store }),
      })
    : await fetch(`${api}/api/pos/auth/staff/pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ store_slug: store, pin: process.env.POS_PIN || (await askHidden('PIN власника: ')) }),
      });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(`вхід → ${res.status} ${data.error ?? ''}`.trim());
  if (data.staff?.role !== 'owner') {
    await logout(api, data.token);
    throw new Error('потрібен вхід власника: товари змінює лише він');
  }
  return data.token;
}

/** The session this run opened ends with it: no owner token is left alive behind a script. */
export async function logout(api, token) {
  try {
    await fetch(`${api}/api/pos/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // Nothing to do: the session will still end at its own expiry.
  }
}
