// HTML for the storefront: one tagged template that escapes every value put
// into it, unless the value is already `Html` (made by `html` itself or by
// `raw`). Everything a store or a buyer typed reaches a page through it — a
// product name, a description, an address — so a `<script>` in a name is text.

export class Html {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type Part = Html | string | number | null | undefined | false | Part[];

function render(part: Part): string {
  if (part === null || part === undefined || part === false) return '';
  if (Array.isArray(part)) return part.map(render).join('');
  if (part instanceof Html) return part.value;
  return escapeHtml(String(part));
}

export function html(strings: TemplateStringsArray, ...values: Part[]): Html {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += render(values[i]) + strings[i + 1];
  return new Html(out);
}

/** Markup this code wrote itself — never anything a store or a buyer typed. */
export function raw(value: string): Html {
  return new Html(value);
}

/**
 * JSON for a `<script type="application/ld+json">`: `<` is written as
 * `\u003c`, so a `</script>` in a product name cannot close the tag.
 */
export function jsonForScript(value: unknown): Html {
  return new Html(JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026'));
}

/** «1 250,50 ₴» — hryvnias with a narrow space for thousands and kopecks only when there are any. */
export function uah(cents: number): string {
  const whole = Math.floor(Math.abs(cents) / 100);
  const kop = Math.abs(cents) % 100;
  const sign = cents < 0 ? '−' : '';
  const digits = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  return `${sign}${digits}${kop ? `,${String(kop).padStart(2, '0')}` : ''} ₴`;
}

/** A long text an owner typed: a block that is one short numbered line («3. Товар і ціна») is a heading. */
export function sections(text: string): Html {
  return html`${text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => (/^\d{1,2}\. [^\n]{1,80}$/.test(block) && !/[.;:]$/.test(block) ? html`<h2>${block}</h2>` : paragraphs(block)))}`;
}

/** Several lines an owner typed, kept as lines. */
export function paragraphs(text: string | null | undefined): Html {
  if (!text) return raw('');
  return html`${text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => html`<p>${block.split('\n').map((line, i) => (i ? [raw('<br>'), line] : line))}</p>`)}`;
}
