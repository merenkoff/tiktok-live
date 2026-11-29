// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AppIcon } from '../../components/AppIcon';
import { LogOut } from '../../platform/glyphs';
import { getSuperExpiry } from '../superApi';
import { ToastHost } from '../ui/ToastHost';
import { SUPER_NAV, activeSection } from './nav';
import { SuperSearch } from './SuperSearch';

/**
 * The super admin's frame (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): the owner
 * cabinet's grey sidebar — the app's icon, the search, the sections as glyph
 * rows in groups, the session and «Вийти» at the foot — in place of a row of
 * five tabs that had no room for a sixth. Below `md` the sidebar is a strip on
 * top and the sections scroll sideways, as in the cabinet.
 */
export function SuperLayout({ onLogout, children }: { onLogout: () => void; children: ReactNode }) {
  const { pathname } = useLocation();
  const current = activeSection(pathname);

  return (
    <div className="min-h-screen bg-sq-surface font-sans text-sq-text md:grid md:grid-cols-[256px_1fr]">
      {/* `z-20`: a sticky box is its own stacking context, and without a level the
          search's list — wider than the sidebar — was painted under the page. */}
      <aside className="relative z-20 flex flex-col border-sq-divider/70 bg-sq-sidebar md:sticky md:top-0 md:h-screen md:border-r">
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-2">
          <AppIcon size={32} className="shrink-0" />
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-bold leading-tight">Супер-адмін</h1>
            <p className="truncate text-xs text-sq-muted">The Live Shop · усі магазини</p>
          </div>
          {/* On a phone the sidebar is a strip on top: «Вийти» is an icon here, not a row of its own. */}
          <button
            type="button"
            onClick={onLogout}
            aria-label="Вийти"
            className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full text-sq-secondary hover:bg-sq-selected/60 md:hidden"
          >
            <LogOut size={20} />
          </button>
        </div>
        <SuperSearch />
        <nav
          aria-label="Розділи"
          className="flex gap-0.5 overflow-x-auto px-2 pb-2 select-none md:flex-1 md:flex-col md:overflow-y-auto"
        >
          {SUPER_NAV.map((group) => (
            <div key={group.label ?? 'home'} role="group" aria-label={group.label ?? 'Головне'} className="flex gap-0.5 md:flex-col">
              {group.label && <span className="hidden px-2.5 pt-4 pb-1 text-xs font-semibold text-sq-muted md:block">{group.label}</span>}
              {group.items.map((item) => {
                const active = current === item.to;
                const Icon = item.glyph;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[38px] items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-[15px] transition-colors ${
                      active ? 'bg-sq-selected font-semibold text-sq-text' : 'font-medium text-sq-text hover:bg-sq-selected/50'
                    }`}
                  >
                    <Icon size={24} className="shrink-0" />
                    <span className="md:flex-1">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="hidden border-t border-sq-divider/70 p-2 md:block">
          <SessionNote />
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-[15px] font-medium text-sq-secondary transition-colors hover:bg-sq-selected/50"
          >
            <LogOut size={20} className="mx-0.5 shrink-0" />
            Вийти
          </button>
        </div>
      </aside>
      <main className="min-h-screen min-w-0 p-5 md:px-10 md:py-9">
        <div className="mx-auto max-w-[1180px]">{children}</div>
      </main>
      <ToastHost />
    </div>
  );
}

const SOON_MS = 10 * 60_000;

/**
 * «Сесія до 18:40». The token lives twelve hours and the server said when it
 * ends; the frame used to throw that away, so the first the operator heard of
 * it was a 401 in the middle of an edit. Amber in the last ten minutes.
 */
function SessionNote() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const until = getSuperExpiry();
  if (!until) return null;
  const left = until.getTime() - now;
  const clock = until.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  return (
    <p
      className={`px-2.5 pb-1.5 text-xs ${left < SOON_MS ? 'font-semibold text-sq-warning' : 'text-sq-muted'}`}
      data-testid="super-session"
    >
      {left <= 0 ? 'Сесія закінчилась' : left < SOON_MS ? `Сесія закінчується о ${clock}` : `Сесія до ${clock}`}
    </p>
  );
}
