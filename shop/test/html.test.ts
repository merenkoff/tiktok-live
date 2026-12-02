import { describe, expect, it } from 'vitest';
import { html, jsonForScript, paragraphs, raw, uah } from '../src/html.js';
import { colourGroups, shownOldPrice } from '../src/pages.js';
import { DRESS } from './fixtures.js';

describe('html', () => {
  it('escapes every value but its own markup', () => {
    const name = '<img src=x onerror=alert(1)>"\'&';
    expect(html`<p title="${name}">${name}${raw('<br>')}</p>`.value).toBe(
      '<p title="&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;">&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;<br></p>'
    );
    expect(html`${['a', html`<b>${'<i>'}</b>`, null, false]}`.value).toBe('a<b>&lt;i&gt;</b>');
  });

  it('keeps JSON-LD from closing its script tag', () => {
    expect(jsonForScript({ name: '</script><script>x' }).value).not.toContain('</script>');
  });

  it('writes hryvnias the shop\'s way', () => {
    expect([uah(69000), uah(138050), uah(5)]).toEqual(['690 ₴', '1 380,50 ₴', '0,05 ₴']);
  });

  it('keeps an owner\'s lines and paragraphs as text', () => {
    expect(paragraphs('Рядок <1>\nрядок 2\n\nабзац').value).toBe('<p>Рядок &lt;1&gt;<br>рядок 2</p><p>абзац</p>');
  });

  it('shows an old price only when every cheapest size has the same one, and groups sizes by colour', () => {
    expect(shownOldPrice(DRESS)).toBe(89000);
    expect(shownOldPrice({ ...DRESS, variants: [DRESS.variants[0], { ...DRESS.variants[1], compare_at_cents: null }] })).toBeNull();
    expect(colourGroups([...DRESS.variants, { ...DRESS.variants[0], id: 72, color: 'рожева' }]).map((g) => [g.colour, g.variants.length])).toEqual([
      ['біла', 2],
      ['рожева', 1],
    ]);
  });
});
