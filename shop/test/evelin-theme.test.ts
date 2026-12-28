// «Evelin Kids», day or night (track ПШ, the plan's §19): the script that
// decides it on the buyer's device, run here as it is shipped, in a sandbox with
// the clock, the device and the storage in the test's hands — and the night
// stylesheet held to its own rules: night only on a screen, only under the
// class the script sets, in colours that can be read.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { EVELIN } from '../src/templates/evelin/template.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const file = (path: string) => readFileSync(`${PUBLIC}/${path}`, 'utf8');
const SCRIPT = file('t/evelin/theme.js');
const NIGHT_CSS = file('t/evelin/kazka-nich.css');

const KEY = 'evelin:theme';
/** Minutes behind UTC, as `getTimezoneOffset` says them: Kyiv in winter, in summer. */
const KYIV = { winter: -120, summer: -180 };

interface World {
  /** 0 = January. */
  month: number;
  time: string;
  /** The device's clock is on summer time now. */
  summer?: boolean;
  /** The zone's two offsets; Kyiv unless a test says otherwise. */
  zone?: { winter: number; summer: number };
  /** The device is in its dark mode. */
  dark?: boolean;
  stored?: string | null;
  /** `blocked`: the storage throws on every call; `readonly`: it reads and refuses to write. */
  storage?: 'ok' | 'blocked' | 'readonly';
  /** The page was already parsed when the script ran. */
  parsed?: boolean;
}

/** The script in a page of our own: what it reads is the world's, what it writes is kept for the test. */
function open(world: World) {
  const now = { month: world.month, time: world.time, summer: world.summer ?? false };
  const zone = world.zone ?? KYIV;
  const classes = new Set<string>();
  const store = new Map<string, string>(world.stored ? [[KEY, world.stored]] : []);
  const mode = world.storage ?? 'ok';
  const bar = { content: '#F7EFE3' };
  const button = { hidden: true, attrs: {} as Record<string, string>, click: null as null | (() => void) };
  const page = { parsed: world.parsed ?? false };
  const onDocument: Record<string, Array<() => void>> = {};
  const onWindow: Record<string, Array<(event: { key: string | null }) => void>> = {};
  const media = { matches: world.dark ?? false, heard: [] as Array<() => void> };
  let tick: (() => void) | null = null;

  class Clock {
    private readonly at: 'now' | 'january' | 'july';
    constructor(_year?: number, month?: number) {
      this.at = month === undefined ? 'now' : month === 0 ? 'january' : 'july';
    }
    getFullYear() { return 2027; }
    getMonth() { return now.month; }
    getHours() { return Number(now.time.slice(0, 2)); }
    getMinutes() { return Number(now.time.slice(3, 5)); }
    getTimezoneOffset() {
      // January is winter in Kyiv; a zone given with the two the other way round has its summer then.
      if (this.at === 'january') return zone.winter;
      if (this.at === 'july') return zone.summer;
      return now.summer ? Math.min(zone.winter, zone.summer) : Math.max(zone.winter, zone.summer);
    }
  }

  const refuse = () => { throw new Error('storage is blocked'); };
  const window = {
    localStorage: {
      getItem: (key: string) => (mode === 'blocked' ? refuse() : store.get(key) ?? null),
      setItem: (key: string, value: string) => (mode === 'ok' ? void store.set(key, value) : refuse()),
      removeItem: (key: string) => (mode === 'ok' ? void store.delete(key) : refuse()),
    },
    matchMedia: (query: string) => {
      expect(query).toBe('(prefers-color-scheme: dark)');
      return { get matches() { return media.matches; }, addEventListener: (_type: string, heard: () => void) => media.heard.push(heard) };
    },
    setInterval: (run: () => void, every: number) => {
      expect(every).toBe(60000);
      tick = run;
    },
    addEventListener: (type: string, heard: (event: { key: string | null }) => void) => (onWindow[type] ??= []).push(heard),
  };
  const document = {
    documentElement: { classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) } },
    get readyState() { return page.parsed ? 'interactive' : 'loading'; },
    // The colour of the browser's bar stands before the script in the head; the moon is in the body.
    querySelector: (selector: string) =>
      selector === 'meta[name="theme-color"]'
        ? { getAttribute: () => bar.content, setAttribute: (_name: string, value: string) => { bar.content = value; } }
        : null,
    querySelectorAll: (selector: string) =>
      selector === '[data-theme-toggle]' && page.parsed
        ? [{
            set hidden(value: boolean) { button.hidden = value; },
            setAttribute: (name: string, value: string) => { button.attrs[name] = value; },
            addEventListener: (type: string, heard: () => void) => { if (type === 'click') button.click = heard; },
          }]
        : [],
    addEventListener: (type: string, heard: () => void) => (onDocument[type] ??= []).push(heard),
  };
  vm.runInNewContext(SCRIPT, { window, document, Date: Clock });

  return {
    get night() { return classes.has('ev-night'); },
    get classes() { return [...classes]; },
    get kept() { return store.get(KEY) ?? null; },
    get bar() { return bar.content; },
    button,
    /** The page is parsed: the script finds the moon and wires it. */
    parse() {
      page.parsed = true;
      for (const heard of onDocument.DOMContentLoaded ?? []) heard();
    },
    tap() {
      expect(button.click, 'the moon is wired').not.toBeNull();
      button.click!();
    },
    /** The clock moves and the page is not told: it lies frozen in the browser's memory. */
    sleepUntil(time: string) {
      now.time = time;
    },
    /** A minute passes on the open page. */
    at(time: string) {
      now.time = time;
      expect(tick, 'the page keeps a clock').not.toBeNull();
      tick!();
    },
    device(dark: boolean) {
      media.matches = dark;
      for (const heard of media.heard) heard();
    },
    /** Another tab wrote to the storage. */
    elsewhere(value: string | null, key: string | null = KEY) {
      if (value) store.set(KEY, value);
      else store.delete(KEY);
      for (const heard of onWindow.storage ?? []) heard({ key });
    },
    shown() {
      for (const heard of onWindow.pageshow ?? []) heard({ key: null });
    },
  };
}

describe('day or night, decided on the device', () => {
  // The table of the plan's §19.2: Kyiv, the 15th, winter time. December: 7:52–15:54. June: 3:46–20:11, and the clock an hour ahead.
  const CLOCK: Array<[string, World, boolean]> = [
    ['noon in December', { month: 11, time: '12:00' }, false],
    ['a minute before sunset in December', { month: 11, time: '15:53' }, false],
    ['sunset in December', { month: 11, time: '15:54' }, true],
    ['a December evening', { month: 11, time: '20:30' }, true],
    ['after midnight in December', { month: 11, time: '00:30' }, true],
    ['a minute before sunrise in December', { month: 11, time: '07:51' }, true],
    ['sunrise in December', { month: 11, time: '07:52' }, false],
    ['seven in the evening in June — the sun is up', { month: 5, time: '19:00', summer: true }, false],
    ['a minute before sunset in June, by the summer clock', { month: 5, time: '21:10', summer: true }, false],
    ['sunset in June, by the summer clock', { month: 5, time: '21:11', summer: true }, true],
    ['after midnight in June', { month: 5, time: '00:30', summer: true }, true],
    ['a minute before sunrise in June', { month: 5, time: '04:45', summer: true }, true],
    ['sunrise in June', { month: 5, time: '04:46', summer: true }, false],
    ['June where the clock is never moved: sunset as the table says', { month: 5, time: '20:11', zone: { winter: -120, summer: -120 } }, true],
    ['June where the clock is never moved: a minute before', { month: 5, time: '20:10', zone: { winter: -120, summer: -120 } }, false],
    ['a zone whose summer is in January: the hour comes off there too', { month: 0, time: '17:21', summer: true, zone: { winter: -660, summer: -600 } }, false],
    ['…and a minute later it is night', { month: 0, time: '17:22', summer: true, zone: { winter: -660, summer: -600 } }, true],
  ];
  for (const [name, world, night] of CLOCK) {
    it(`${name}: ${night ? 'night' : 'day'}`, () => {
      expect(open(world).night).toBe(night);
    });
  }

  it('is night on a device in its dark mode, whatever the hour', () => {
    expect(open({ month: 5, time: '12:00', summer: true, dark: true }).night).toBe(true);
    expect(open({ month: 5, time: '12:00', summer: true, dark: false }).night).toBe(false);
  });

  it('puts the night on the root before the page is parsed, and nothing else there', () => {
    const page = open({ month: 11, time: '21:00' });
    expect(page.classes).toEqual(['ev-night']);
    // The browser's own bar follows at once: its colour stands before the script in the head.
    expect(page.bar).toBe('#181E35');
    // The moon is not parsed yet, and nothing breaks for that.
    expect(page.button.hidden).toBe(true);
    expect(open({ month: 11, time: '12:00' }).classes).toEqual([]);
  });

  it('keeps what a person chose over the hour and the device', () => {
    expect(open({ month: 11, time: '21:00', stored: 'day' }).night).toBe(false);
    expect(open({ month: 11, time: '21:00', dark: true, stored: 'day' }).night).toBe(false);
    expect(open({ month: 11, time: '12:00', stored: 'night' }).night).toBe(true);
    // Anything else in the storage is no choice.
    for (const junk of ['dark', 'NIGHT', '1', ' ']) expect(open({ month: 11, time: '12:00', stored: junk }).night, junk).toBe(false);
  });
});

describe('the moon in the header', () => {
  it('is shown by the script and says what it does', () => {
    const page = open({ month: 11, time: '12:00' });
    page.parse();
    expect(page.button.hidden).toBe(false);
    expect(page.button.attrs).toEqual({ 'aria-pressed': 'false', title: 'Увімкнути нічну тему' });
    const night = open({ month: 11, time: '21:00' });
    night.parse();
    expect(night.button.attrs).toEqual({ 'aria-pressed': 'true', title: 'Увімкнути денну тему' });
  });

  it('wires itself at once on a page that is already parsed', () => {
    const page = open({ month: 11, time: '12:00', parsed: true });
    expect(page.button.hidden).toBe(false);
    page.tap();
    expect(page.night).toBe(true);
  });

  it('by day: a tap is the night, kept on the device; a second tap drops the choice', () => {
    const page = open({ month: 11, time: '12:00' });
    page.parse();
    page.tap();
    expect([page.night, page.kept, page.bar, page.button.attrs['aria-pressed']]).toEqual([true, 'night', '#181E35', 'true']);
    page.tap();
    // Day is what the hour shows by itself: nothing is kept, and the evening will bring the night again.
    expect([page.night, page.kept, page.bar, page.button.attrs['aria-pressed']]).toEqual([false, null, '#F7EFE3', 'false']);
    page.at('16:00');
    expect(page.night).toBe(true);
  });

  it('in the evening: a tap is the day, kept — the next evening too; a second tap goes back to the evening', () => {
    const page = open({ month: 11, time: '21:00' });
    page.parse();
    page.tap();
    expect([page.night, page.kept]).toEqual([false, 'day']);
    // The same device the next evening.
    const next = open({ month: 11, time: '21:00', stored: page.kept });
    next.parse();
    expect(next.night).toBe(false);
    next.tap();
    expect([next.night, next.kept]).toEqual([true, null]);
  });

  it('a kept night holds through the next day, and one tap gives the day and the clock back', () => {
    // «Night» kept from a tap by day; the next day at noon the page is still night, and one tap gives the day and the clock back.
    const page = open({ month: 11, time: '12:00', stored: 'night' });
    page.parse();
    expect(page.night).toBe(true);
    page.tap();
    expect([page.night, page.kept]).toEqual([false, null]);
  });

  it('works where the device keeps nothing: the choice lives as long as the page', () => {
    for (const storage of ['blocked', 'readonly'] as const) {
      const page = open({ month: 11, time: '12:00', storage });
      page.parse();
      page.tap();
      expect(page.night, storage).toBe(true);
      page.at('12:01');
      expect(page.night, storage).toBe(true);
      page.tap();
      expect(page.night, storage).toBe(false);
      // …and the evening still comes by itself.
      page.at('16:00');
      expect(page.night, storage).toBe(true);
    }
  });
});

describe('an open page follows the evening by itself', () => {
  it('by the clock, a minute at a time', () => {
    const page = open({ month: 11, time: '15:53' });
    page.parse();
    expect(page.night).toBe(false);
    page.at('15:54');
    expect([page.night, page.bar, page.button.attrs['aria-pressed']]).toEqual([true, '#181E35', 'true']);
    page.at('07:52');
    expect([page.night, page.bar]).toEqual([false, '#F7EFE3']);
  });

  it('by the device’s own switch, at once', () => {
    const page = open({ month: 5, time: '12:00', summer: true });
    page.parse();
    page.device(true);
    expect(page.night).toBe(true);
    page.device(false);
    expect(page.night).toBe(false);
  });

  it('by a choice made in another tab — and never against a choice of its own', () => {
    const page = open({ month: 11, time: '12:00' });
    page.parse();
    page.elsewhere('night');
    expect(page.night).toBe(true);
    page.elsewhere(null);
    expect(page.night).toBe(false);
    // The storage emptied whole (no key named) is read again too.
    page.elsewhere('night', null);
    expect(page.night).toBe(true);
    // A kept «day» holds through the evening and a dark device.
    const kept = open({ month: 11, time: '12:00', stored: 'day' });
    kept.parse();
    kept.at('21:00');
    kept.device(true);
    expect(kept.night).toBe(false);
  });

  it('when it is brought back from the browser’s memory in another hour', () => {
    const page = open({ month: 11, time: '12:00' });
    page.parse();
    // Left at noon, shown again in the evening: no minute ticked in between.
    page.sleepUntil('21:00');
    expect(page.night).toBe(false);
    page.shown();
    expect([page.night, page.bar]).toEqual([true, '#181E35']);
  });
});

// ── the table of sunrise and sunset ──────────────────────────────────────────

/** Sunrise and sunset by the NOAA solar equations, minutes after midnight of a fixed zone. */
function sun(year: number, month: number, day: number, lat: number, lon: number, zoneHours: number) {
  const rad = Math.PI / 180;
  const julian = Date.UTC(year, month, day, 12) / 86400000 + 2440587.5;
  const T = (julian - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C =
    Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * rad) * 0.000289;
  const omega = (125.04 - 1934.136 * T) * rad;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
  const y = Math.tan((eps / 2) * rad) ** 2;
  const eqTime =
    (4 *
      (y * Math.sin(2 * L0 * rad) -
        2 * e * Math.sin(M * rad) +
        4 * e * y * Math.sin(M * rad) * Math.cos(2 * L0 * rad) -
        0.5 * y * y * Math.sin(4 * L0 * rad) -
        1.25 * e * e * Math.sin(2 * M * rad))) /
    rad;
  const hourAngle = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)) / rad;
  const noon = 720 - 4 * lon - eqTime + zoneHours * 60;
  return { rise: noon - 4 * hourAngle, set: noon + 4 * hourAngle };
}

describe('the hours of the night', () => {
  const table = (name: string) => JSON.parse(new RegExp(`var ${name} = (\\[[^\\]]+\\]);`).exec(SCRIPT)![1]!) as number[];
  const RISE = table('RISE');
  const SET = table('SET');

  it('are sunrise and sunset in Kyiv on the 15th of each month, in winter time', () => {
    expect(RISE).toHaveLength(12);
    expect(SET).toHaveLength(12);
    for (let month = 0; month < 12; month++) {
      const real = sun(2027, month, 15, 50.45, 30.52, 2);
      expect(Math.abs(RISE[month]! - real.rise), `sunrise, month ${month + 1}`).toBeLessThanOrEqual(2);
      expect(Math.abs(SET[month]! - real.set), `sunset, month ${month + 1}`).toBeLessThanOrEqual(2);
    }
  });

  it('are never more than three quarters of an hour from any day of their month, nor from Lviv or Kharkiv by more than an hour', () => {
    let worst = 0;
    let apart = 0;
    for (let month = 0; month < 12; month++) {
      const days = new Date(Date.UTC(2027, month + 1, 0)).getUTCDate();
      for (let day = 1; day <= days; day++) {
        const kyiv = sun(2027, month, day, 50.45, 30.52, 2);
        worst = Math.max(worst, Math.abs(kyiv.set - SET[month]!), Math.abs(kyiv.rise - RISE[month]!));
        for (const [lat, lon] of [[49.84, 24.03], [49.99, 36.23]] as const) {
          const there = sun(2027, month, day, lat, lon, 2);
          apart = Math.max(apart, Math.abs(there.set - SET[month]!), Math.abs(there.rise - RISE[month]!));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(45);
    expect(apart).toBeLessThanOrEqual(60);
  });
});

// ── the night stylesheet ─────────────────────────────────────────────────────

interface Rule {
  selectors: string[];
  body: string;
  media: string[];
}

/** Every style rule of a stylesheet with the `@media` blocks it stands in (comments taken out first). */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const walk = (from: number, to: number, media: string[]) => {
    let at = from;
    while (at < to) {
      const open = text.indexOf('{', at);
      if (open < 0 || open >= to) return;
      let depth = 1;
      let close = open + 1;
      for (; close < to && depth; close++) depth += text[close] === '{' ? 1 : text[close] === '}' ? -1 : 0;
      const head = text.slice(at, open).trim();
      if (head.startsWith('@media')) walk(open + 1, close - 1, [...media, head.slice(6).trim()]);
      else rules.push({ selectors: head.split(',').map((s) => s.trim()), body: text.slice(open + 1, close - 1), media });
      at = close;
    }
  };
  walk(0, text.length, []);
  return rules;
}

const hex = (css: string, name: string) => new RegExp(`${name}:(#[0-9A-Fa-f]{6})`).exec(css)![1]!;
const rgb = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
/** WCAG relative luminance and contrast. */
const luminance = (colour: number[]) =>
  colour.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** A colour laid over another at some opacity. */
const over = (top: number[], alpha: number, under: number[]) => top.map((v, i) => v * alpha + under[i]! * (1 - alpha));

describe('the night stylesheet', () => {
  const rules = rulesOf(NIGHT_CSS);

  it('is the last stylesheet of the store’s template, after the day’s three', () => {
    expect(EVELIN.styles).toEqual(['t/evelin/evelin.css', 't/evelin/kazka.css', 't/evelin/kazka-knyzhka.css', 't/evelin/kazka-nich.css']);
  });

  it('draws the night only on a screen and only under the class the script sets', () => {
    expect(rules.length).toBeGreaterThan(20);
    const night = rules.filter((rule) => rule.selectors.some((s) => s.includes('.ev-night')));
    const day = rules.filter((rule) => !night.includes(rule));
    // By day the sheet only shapes the moon's button and hides what is the night's: the sun and the light wordmark —
    // and the button itself where the header's row has no room for it (measured: under 310 px it lies on the wordmark).
    expect(day.map((rule) => [rule.selectors.join(','), rule.media.join()])).toEqual([
      ['.ev-theme', ''],
      ['.ev-theme .ev-sun,.ev-wm-night', ''],
      ['.ev-theme', '(max-width:309px)'],
    ]);
    expect(day[2]!.body).toBe('display:none');
    for (const rule of night) {
      // Paper is printed by day, whatever the screen shows.
      expect(rule.media[0], rule.selectors.join()).toBe('screen');
      for (const selector of rule.selectors) expect(selector, selector).toMatch(/^\.ev-night(?![\w-])/);
    }
  });

  it('leaves the paper to the day: nothing on the sheet itself is recoloured', () => {
    // What gets the night's values are the places of the sky; the sheet — `.ev-main` — is given the day's own paper.
    const sky = rules.find((rule) => rule.body.includes('--ev-text:var(--ev-night-ink)'))!;
    // The announcement sits between the cover and chapter one, so it is the same sky, not a strip of paper.
    expect(sky.selectors).toEqual(['.ev-night .ev-cover', '.ev-night .ev-notice', '.ev-night .ev-community', '.ev-night .ev-social', '.ev-night .ev-foot']);
    const sheet = rules.find((rule) => rule.selectors.includes('.ev-night .ev-main'))!;
    expect(sheet.body).toContain('--ev-sheet:var(--ev-bg)');
    expect(sheet.body).toContain('background:var(--ev-sheet)');
    // What the browser draws itself follows: the page's own scrollbar is the night's, fields and lists on paper the day's.
    expect(rules.find((rule) => rule.selectors.join() === '.ev-night')!.body).toContain('color-scheme:dark');
    expect(sheet.body).toContain('color-scheme:light');
    expect(rules.find((rule) => rule.selectors.join() === '.ev-night .ev-menu-panel')!.body).toBe('color-scheme:light');
    for (const rule of rules) {
      if (rule === sky) continue;
      // No other rule moves the colours every page reads.
      expect(rule.body, rule.selectors.join()).not.toMatch(/--ev-(?:text|sub|surface|accent|second|rule)\s*:/);
    }
  });

  it('writes on the night in colours that can be read, and never in plum', () => {
    const night = rgb(hex(NIGHT_CSS, '--ev-night'));
    const dusk = rgb(hex(NIGHT_CSS, '--ev-dusk'));
    const ink = rgb(hex(NIGHT_CSS, '--ev-night-ink'));
    const sub = rgb(hex(NIGHT_CSS, '--ev-night-sub'));
    const glow = rgb(hex(NIGHT_CSS, '--ev-glow'));
    const link = rgb(hex(NIGHT_CSS, '--ev-night-link'));
    // A card on the sky: a little light over the night (the opacity is the stylesheet's own).
    const alpha = Number(/--ev-surface:rgba\(251,246,243,(\.\d+)\)/.exec(NIGHT_CSS)![1]);
    const card = over(ink, alpha, night);
    for (const [name, ground] of [['night', night], ['dusk', dusk], ['card', card]] as const) {
      for (const [what, colour] of [['text', ink], ['quiet text', sub], ['accent', glow], ['link', link]] as const) {
        expect(contrast(colour, ground), `${what} on ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // A button on the sky is blush with the night's ink; the bookmark of a broadcast is the same pair.
    expect(contrast(night, glow)).toBeGreaterThanOrEqual(4.5);
    // Why plum is taken off the night: it cannot be read there.
    const plum = rgb(hex(file('t/evelin/evelin.css'), '--ev-plum'));
    expect(contrast(plum, night)).toBeLessThan(3);
    expect(NIGHT_CSS.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/912C62/i);
  });

  it('keeps the look within its weight: the stylesheets of the store’s template together, the night’s included', () => {
    const bytes = EVELIN.styles.map((path) => Buffer.byteLength(file(path)));
    // The budget of ПШ8-А for a look's own styles.
    expect(bytes.reduce((sum, b) => sum + b, 0)).toBeLessThanOrEqual(40_000);
  });
});

it('lays the filters over the dimmed page on a phone, so a tap in them is a tap in the form and not «close»', () => {
  // The dim is the summary's own ::before, painted inside the summary's stacking context: the
  // form must stand above the summary, or every tap on a size closes the drawer (seen on a
  // phone after #664, where the form had 41 and the summary 42).
  const css = file('t/evelin/evelin.css');
  const z = (selector: string) => {
    const rule = new RegExp(`${selector.replace(/[[\]>.]/g, '\\$&')}\\{[^}]*z-index:(-?\\d+)`).exec(css);
    expect(rule, selector).not.toBeNull();
    return Number(rule![1]);
  };
  const summary = z('.ev-filters[open]>summary');
  const form = z('.ev-filters[open]>.ev-filter-form');
  expect(form).toBeGreaterThan(summary);
  expect(css).toMatch(/\.ev-filters\[open\]>summary::before\{content:"";position:fixed;z-index:-1;inset:0/);
  // The drawer is the phone's below 700 px — the width the list page asks shop.js to shut it under.
  expect(css).toContain('@media(max-width:699px){.ev-filters[open]{');
  // Nothing after it moves the drawer's layers.
  for (const path of EVELIN.styles.filter((p) => p !== 't/evelin/evelin.css')) {
    expect(file(path), path).not.toMatch(/\.ev-filters\[open\][^{]*\{[^}]*z-index/);
  }
});

it('wraps long owner text and marks keyboard focus on broadcast links in both themes', () => {
  const book = file('t/evelin/kazka-knyzhka.css');
  expect(book).toContain('.ev-cover,.ev-notice,.ev-about,.ev-tt-text{overflow-wrap:anywhere}');
  expect(book).toContain('.ev-tt a:focus-visible{outline:3px solid var(--ev-text)');
  expect(contrast(rgb(hex(file('t/evelin/evelin.css'), '--ev-ink')), rgb(hex(book, '--ev-surface')))).toBeGreaterThanOrEqual(4.5);
});

it('stops a jump under the sticky header, not behind it — «Одразу до каталогу» shows the heading it leads to', () => {
  expect(file('t/evelin/evelin.css')).toContain('html{scroll-padding-top:130px}');
});
