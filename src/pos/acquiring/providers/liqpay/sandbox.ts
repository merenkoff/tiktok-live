// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/liqpay/sandbox.ts
//
// The ОП1 sandbox run of TechDocs/POS_ONLINE_PAYMENT.md §13.3, by hand,
// against LiqPay's sandbox. Not a test: it talks to https://www.liqpay.ua/.
//
//   npm run acquiring:sandbox:liqpay                       every step
//   npm run acquiring:sandbox:liqpay -- --steps=1,5         chosen steps
//   npm run acquiring:sandbox:liqpay -- --tunnel=https://…  an address you already have
//   npm run acquiring:sandbox:liqpay -- --retry-wait=15     minutes to watch for repeated notifications
//
// Keys from `.env` (never the repository): LIQPAY_SANDBOX_PUBLIC_KEY and
// LIQPAY_SANDBOX_PRIVATE_KEY — LiqPay cabinet → the shop → API keys → the
// SANDBOX pair. A key without the `sandbox_` prefix is refused: this script
// never touches real money.
//
// LiqPay's notifications must reach us and there are no routes in ОП1, so it
// starts a local listener (port 5098, LIQPAY_SANDBOX_PORT) and a temporary
// tunnel to it — `cloudflared tunnel --url`, no account, alive only while the
// run is (`brew install cloudflared`). The listener also serves the payment
// page with the CSP the storefront will have on its own (ОП-Д11):
// `form-action 'self' https://www.liqpay.ua`. A person types the TEST cards on
// LiqPay's page; we never take card data.
//
// Every run keeps its own folder: src/__tests__/fixtures/liqpay/runs/<run>/
// with one file per step, `console.log` and `run.json`. Keys are masked; a
// notification is stored decoded, with which hash its signature matched.

import 'dotenv/config';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { LIQPAY_API_VERSION, apiRequest, decodeData, signatureMatches, type LiqPaySignatureAlg } from './client.js';
import { centsToAmount, eventOf, expiredDate, liqpayProvider } from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, '..', '..', '..', '..', '__tests__', 'fixtures', 'liqpay');
const RUN_ID = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-');
const RUN_DIR = path.join(FIXTURES_DIR, 'runs', RUN_ID);
const STARTED_AT = new Date().toISOString();

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'] as const;
  })
);
const STEPS = new Set((args.get('steps') ?? '1,2,3,4,5,6,7,8,9').split(',').map((s) => Number(s.trim())));
const RETRY_WAIT_MIN = Number(args.get('retry-wait') ?? 15);
const PORT = Number(process.env.LIQPAY_SANDBOX_PORT || 5098);

const transcript: string[] = [];
for (const level of ['log', 'warn', 'error'] as const) {
  const original = console[level].bind(console);
  console[level] = (...parts: unknown[]): void => {
    transcript.push(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' '));
    original(...parts);
  };
}

const publicKey = process.env.LIQPAY_SANDBOX_PUBLIC_KEY?.trim() ?? '';
const privateKey = process.env.LIQPAY_SANDBOX_PRIVATE_KEY?.trim() ?? '';
if (!publicKey.startsWith('sandbox_') || !privateKey.startsWith('sandbox_')) {
  console.error('Потрібні LIQPAY_SANDBOX_PUBLIC_KEY і LIQPAY_SANDBOX_PRIVATE_KEY з префіксом sandbox_ у .env.');
  process.exit(2);
}
const creds = { public_key: publicKey, private_key: privateKey };

const mask = (value: unknown): unknown => {
  if (typeof value === 'string') return value.split(publicKey).join('sandbox_…').split(privateKey).join('•••');
  if (Array.isArray(value)) return value.map(mask);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mask(v)]));
  return value;
};

fs.mkdirSync(RUN_DIR, { recursive: true });
const steps: Array<{ step: string; at: string; [k: string]: unknown }> = [];
function save(step: string, record: Record<string, unknown>): void {
  const entry = { step, at: new Date().toISOString(), ...(mask(record) as Record<string, unknown>) };
  steps.push(entry);
  fs.writeFileSync(path.join(RUN_DIR, `${step}.json`), `${JSON.stringify(entry, null, 2)}\n`);
  console.log(`  → ${step}.json`);
}

// ── the listener: notifications, the buyer's return, the payment page ────────

interface Notification {
  at: string;
  ref: string | null;
  status: string | null;
  matched: LiqPaySignatureAlg | null;
  answered: number;
  data: Record<string, unknown> | null;
}
const notifications: Notification[] = [];
const returns: Array<{ at: string; method: string; contentType: string | null; body: string; query: string }> = [];
/** Answer this ref's FIRST notification with this HTTP status (step 3). */
const failFirstFor = new Map<string, number>();
const pages = new Map<string, { action: string; fields: Record<string, string> }>();

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
  });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://local');
  const body = req.method === 'POST' ? await readBody(req) : '';
  if (url.pathname === '/notify' && req.method === 'POST') {
    const form = new URLSearchParams(body);
    const data = form.get('data') ?? '';
    const signature = form.get('signature') ?? '';
    const matched = signatureMatches(privateKey, data, signature, 'sha3-256')
      ? 'sha3-256'
      : signatureMatches(privateKey, data, signature, 'sha1')
        ? 'sha1'
        : null;
    const decoded = decodeData(data);
    const ref = decoded?.order_id == null ? null : String(decoded.order_id);
    const first = ref != null && !notifications.some((n) => n.ref === ref);
    const answered = first && ref && failFirstFor.has(ref) ? failFirstFor.get(ref)! : 200;
    notifications.push({ at: new Date().toISOString(), ref, status: decoded?.status == null ? null : String(decoded.status), matched, answered, data: decoded });
    console.log(`  ← повідомлення ${ref ?? '?'}: ${String(decoded?.status)}, підпис ${matched ?? 'НЕ ЗБІГСЯ'}, відповідаємо ${answered}`);
    res.writeHead(answered, { 'content-type': 'text/plain' }).end(answered === 200 ? 'ok' : 'fail on purpose');
    return;
  }
  if (url.pathname === '/result') {
    returns.push({ at: new Date().toISOString(), method: req.method ?? '', contentType: req.headers['content-type'] ?? null, body, query: url.search });
    console.log(`  ← покупець повернувся: ${req.method} ${url.search} ${body ? `(${body.length} байт тіла)` : ''}`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>Повернулись з LiqPay. Можна закрити вкладку.</p>');
    return;
  }
  const page = url.pathname.startsWith('/pay/') ? pages.get(decodeURIComponent(url.pathname.slice(5))) : undefined;
  if (page) {
    const origin = new URL(page.action).origin;
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      // What the storefront's payment page will send (ОП-Д11): forms to itself and LiqPay only.
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${origin}`,
    });
    res.end(`<!doctype html><meta charset="utf-8"><title>sandbox</title>
<form method="POST" action="${esc(page.action)}">
${Object.entries(page.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('\n')}
<button style="font-size:20px;padding:12px 24px">Оплатити (LiqPay sandbox)</button></form>`);
    return;
  }
  res.writeHead(404).end();
}

async function startTunnel(): Promise<{ url: string; child: ChildProcess | null }> {
  const given = args.get('tunnel');
  if (given && given !== 'true') return { url: given.replace(/\/+$/, ''), child: null };
  return new Promise((resolve, reject) => {
    const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`]);
    const timer = setTimeout(() => reject(new Error('cloudflared не дав адреси за 60 с')), 60_000);
    const look = (chunk: Buffer) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString());
      if (m) {
        clearTimeout(timer);
        resolve({ url: m[0], child });
      }
    };
    child.stdout.on('data', look);
    child.stderr.on('data', look);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared не запустився (${e.message}): brew install cloudflared`));
    });
  });
}

// ── helpers ──────────────────────────────────────────────────────────────────

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q: string) => rl.question(`\n${q}\n> `);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(what: string, find: () => T | undefined, minutes: number): Promise<T | undefined> {
  const until = Date.now() + minutes * 60_000;
  while (Date.now() < until) {
    const found = find();
    if (found !== undefined) return found;
    await sleep(1000);
  }
  console.warn(`  ✗ не дочекались: ${what} (${minutes} хв)`);
  return undefined;
}

async function raw(params: Record<string, unknown>, alg?: LiqPaySignatureAlg): Promise<Record<string, unknown>> {
  try {
    return await apiRequest(privateKey, { version: LIQPAY_API_VERSION, public_key: publicKey, ...params }, { signal: AbortSignal.timeout(20_000), alg });
  } catch (error) {
    return { thrown: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

function readable(json: Record<string, unknown>): unknown {
  try {
    return eventOf(json);
  } catch (error) {
    return { notAnEvent: error instanceof Error ? error.message : String(error) };
  }
}

let base = '';
function checkoutPage(ref: string, amountCents: number, expiresAt?: Date): string {
  const checkout = liqpayProvider.checkout(creds, {
    ref,
    amountCents,
    description: `Sandbox ОП1 · ${ref}`,
    serverUrl: `${base}/notify`,
    resultUrl: `${base}/result`,
    expiresAt: expiresAt ?? null,
  });
  const key = `${ref}-${pages.size}`;
  pages.set(key, { action: checkout.action, fields: { ...checkout.fields } });
  return `${base}/pay/${encodeURIComponent(key)}`;
}

const refOf = (letter: string) => `sb-${RUN_ID.toLowerCase()}-${letter}`;

// ── the run ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`LiqPay sandbox run ${RUN_ID} → ${path.relative(process.cwd(), RUN_DIR)}`);

  if (STEPS.has(1)) {
    console.log('\n[1] Який хеш приймає запит: статус вигаданого платежу, підписаний SHA3-256, потім SHA-1');
    const ref = refOf('probe');
    save('1_status_sha3', { request: { action: 'status', order_id: ref, alg: 'sha3-256' }, answer: await raw({ action: 'status', order_id: ref }, 'sha3-256') });
    save('1_status_sha1', { request: { action: 'status', order_id: ref, alg: 'sha1' }, answer: await raw({ action: 'status', order_id: ref }, 'sha1') });
  }

  const needsListener = [2, 3, 4, 5, 6, 7, 8, 9].some((s) => STEPS.has(s));
  if (!needsListener) return;

  const server = createServer((req, res) => void handle(req, res).catch(() => res.writeHead(500).end()));
  await new Promise<void>((r) => server.listen(PORT, r));
  const tunnel = await startTunnel();
  base = tunnel.url;
  console.log(`\nПриймач: http://localhost:${PORT}, тунель: ${base}`);
  try {
    const a = refOf('a');
    if (STEPS.has(2) || STEPS.has(3) || STEPS.has(4)) {
      console.log('\n[2–4] Оплата 12,34 грн карткою 4242 4242 4242 4242; перше повідомлення отримає 500');
      failFirstFor.set(a, 500);
      const page = checkoutPage(a, 1234);
      await ask(`Відкрийте ${page} , натисніть «Оплатити», введіть 4242 4242 4242 4242 (будь-який майбутній строк, будь-який CVV) і поверніться. Enter — далі.`);
      await waitFor('перше повідомлення', () => notifications.find((n) => n.ref === a), 15);
      if (STEPS.has(3)) {
        console.log(`  чекаємо повторів ${RETRY_WAIT_MIN} хв…`);
        await sleep(RETRY_WAIT_MIN * 60_000);
      }
      save('2_pay_success', { ref: a, page_csp: `form-action 'self' ${new URL(pages.values().next().value!.action).origin}`, notifications: notifications.filter((n) => n.ref === a) });
      save('4_result_url', { returns });
    }
    if (STEPS.has(5)) {
      console.log('\n[5] Статус після оплати');
      const answer = await raw({ action: 'status', order_id: a });
      save('5_status_paid', { answer, read_as: readable(answer) });
    }
    if (STEPS.has(6)) {
      console.log('\n[6] Повернення частинами: 5,00, ще 5,00, решта 2,34');
      for (const [i, cents] of [500, 500, 234].entries()) {
        const answer = await raw({ action: 'refund', order_id: a, amount: centsToAmount(cents) });
        const after = await raw({ action: 'status', order_id: a });
        save(`6_refund_${i + 1}`, { amount: centsToAmount(cents), answer, status_after: after, read_as: readable(after) });
      }
      await sleep(10_000);
      save('6_refund_notifications', { notifications: notifications.filter((n) => n.ref === a) });
    }
    if (STEPS.has(7)) {
      const b = refOf('b');
      console.log('\n[7] Відмова (4000 0000 0000 0002 → limit), потім той самий order_id ще раз');
      await ask(`Відкрийте ${checkoutPage(b, 500)} і оплатіть карткою 4000 0000 0000 0002. Enter — далі.`);
      await waitFor('повідомлення про відмову', () => notifications.find((n) => n.ref === b), 10);
      const failed = await raw({ action: 'status', order_id: b });
      const again = checkoutPage(b, 500);
      const seen = await ask(`Тепер відкрийте ${again} (ТОЙ САМИЙ order_id) і спробуйте 4242 4242 4242 4242. Що показала сторінка LiqPay? (одним рядком)`);
      await sleep(15_000);
      save('7_decline_and_reuse', { ref: b, status_after_decline: failed, read_as: readable(failed), page_said_on_reuse: seen, status_after_reuse: await raw({ action: 'status', order_id: b }), notifications: notifications.filter((n) => n.ref === b) });
    }
    if (STEPS.has(8)) {
      const c = refOf('c');
      console.log('\n[8] 3-D Secure (4000 0000 0000 3063)');
      await ask(`Відкрийте ${checkoutPage(c, 700)} і оплатіть карткою 4000 0000 0000 3063, пройдіть перевірку. Enter — далі.`);
      await waitFor('повідомлення 3DS', () => notifications.find((n) => n.ref === c && n.status === 'success'), 10);
      save('8_3ds', { ref: c, notifications: notifications.filter((n) => n.ref === c), status: await raw({ action: 'status', order_id: c }) });
    }
    if (STEPS.has(9)) {
      const d = refOf('d');
      console.log('\n[9] Строк оплати 2 хв, не платимо');
      const expiresAt = new Date(Date.now() + 2 * 60_000);
      const page = checkoutPage(d, 300, expiresAt);
      await ask(`Відкрийте ${page} , натисніть «Оплатити», але НЕ платіть — просто подивіться сторінку й закрийте. Enter — далі (чекаємо 3 хв).`);
      await sleep(3 * 60_000);
      save('9_expired', { ref: d, expired_date: expiredDate(expiresAt), status: await raw({ action: 'status', order_id: d }), notifications: notifications.filter((n) => n.ref === d) });
    }
  } finally {
    rl.close();
    server.close();
    tunnel.child?.kill();
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => {
    fs.writeFileSync(path.join(RUN_DIR, 'console.log'), `${(mask(transcript) as string[]).join('\n')}\n`);
    fs.writeFileSync(
      path.join(RUN_DIR, 'run.json'),
      `${JSON.stringify({ run: RUN_ID, startedAt: STARTED_AT, finishedAt: new Date().toISOString(), steps: [...STEPS], files: steps.map((s) => s.step) }, null, 2)}\n`
    );
    rl.close();
  });
