// How a store looks (Д11): one clean default theme, and a store's own look
// where it has one. A theme is CSS custom properties over the one stylesheet,
// so a new look is a set of colours and a font, never a second page.

export interface Theme {
  id: string;
  /** Custom properties for `:root`, as `name: value`. */
  vars: Record<string, string>;
  /** A Google Fonts family to load for headings, or null for the system stack. */
  headingFont: string | null;
}

const DEFAULT: Theme = {
  id: 'default',
  vars: {
    '--bg': '#f2f5f7',
    '--card': '#ffffff',
    '--ink': '#1c2026',
    '--muted': '#6b7480',
    '--line': '#e3e8ee',
    '--accent': '#1a73e8',
    '--accent-ink': '#ffffff',
    '--sale': '#d93025',
    '--radius': '14px',
  },
  headingFont: null,
};

/** A boutique's soft, warm look — the first store's own (Д11). */
const EVELIN: Theme = {
  id: 'evelin',
  vars: {
    '--bg': '#faf6f2',
    '--card': '#ffffff',
    '--ink': '#2b2321',
    '--muted': '#8a7d77',
    '--line': '#efe6df',
    '--accent': '#b5677d',
    '--accent-ink': '#ffffff',
    '--sale': '#c0392b',
    '--radius': '18px',
  },
  headingFont: 'Playfair Display',
};

/** Which store has its own look. A store missing here takes the default. */
const THEME_BY_STORE: Record<string, Theme> = {
  evelin: EVELIN,
};

export function themeFor(code: string): Theme {
  return THEME_BY_STORE[code] ?? DEFAULT;
}

export function themeCss(theme: Theme): string {
  const vars = Object.entries(theme.vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
  const font = theme.headingFont ? `--heading-font:'${theme.headingFont}',Georgia,serif` : '';
  return `:root{${vars}${font ? `;${font}` : ''}}`;
}
