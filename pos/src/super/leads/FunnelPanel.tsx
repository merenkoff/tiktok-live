// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { interestLabel } from '../leadLabels';
import { daysText, funnelSteps, medianLines, onboardingLine, percent } from '../lib/leadFunnel';
import { FUNNEL_WINDOWS } from '../lib/leadParams';
import { SUPER_STORES } from '../shell/nav';
import { superApi, type SuperLeadFunnel } from '../superApi';
import { chipClass } from '../ui/classes';

const WINDOW_LABEL: Record<number, string> = { 30: '30 днів', 90: '90 днів', 365: 'Рік' };

/**
 * «Воронка» over the leads' list (TechDocs/POS_SUPER_ADMIN_V2.md, СА7): of
 * those who wrote in the window — how many were reached, shown a demo and
 * became clients, how long the road takes, and which of the window's new shops
 * have not sold yet. Four numbers at a glance; the sources and the waiting
 * shops behind «Докладніше», so the list under it stays where the work is.
 *
 * It draws nothing while it has nothing — and nothing at all on a server that
 * has no funnel (a 404): the page is then the list it was. Any other failure
 * (a deploy, no network) is ONE line with «Спробувати ще раз», and the next
 * read — that button, another window, a lead that changed — draws it again:
 * a blip must not take the funnel away until the page is reloaded.
 */
export function FunnelPanel({ days, onDays, version }: { days: number; onDays: (days: number) => void; version: number }) {
  const [funnel, setFunnel] = useState<SuperLeadFunnel | null>(null);
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let alive = true;
    superApi
      .leadFunnel(days)
      .then((f) => {
        if (!alive) return;
        setFunnel(f);
        setFailed(false);
      })
      .catch((err) => {
        if (!alive) return;
        // An older server has no funnel; anything else may answer next time. The list below waits for neither.
        if ((err as { response?: { status?: number } })?.response?.status === 404) setGone(true);
        else setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [days, version, attempt]);

  const retry = failed ? (
    <p role="alert" className="text-[14px] text-sq-secondary" data-testid="lead-funnel-failed">
      {funnel ? 'Воронку не оновлено — числа нижче можуть бути старі.' : 'Воронку не завантажено.'}{' '}
      <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-semibold text-sq-blue hover:underline">
        Спробувати ще раз
      </button>
    </p>
  ) : null;

  if (gone) return null;
  if (!funnel) return retry;
  const steps = funnelSteps(funnel);
  const medians = medianLines(funnel);
  const shops = onboardingLine(funnel);
  const sources = funnel.sources.filter((s) => s.leads > 0);
  const interests = funnel.interests.filter((s) => s.leads > 0);

  return (
    <section className="space-y-3 rounded-card bg-white p-4 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]" aria-label="Воронка" data-testid="lead-funnel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[17px] font-semibold text-sq-text">Воронка</h2>
        <div className="flex gap-1.5" role="group" aria-label="Період воронки">
          {FUNNEL_WINDOWS.map((w) => (
            <button key={w} type="button" aria-pressed={days === w} onClick={() => onDays(w)} className={chipClass(days === w)}>
              {WINDOW_LABEL[w]}
            </button>
          ))}
        </div>
      </div>
      {retry}

      <ol className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {steps.map((step) => (
          <li key={step.id} className="min-w-0" data-testid={`funnel-${step.id}`}>
            <div className="text-[13px] text-sq-secondary">{step.label}</div>
            <div className="flex items-baseline gap-2">
              <span className="text-[26px] font-semibold tabular-nums leading-tight text-sq-text">{step.count}</span>
              {step.share && <span className="text-[14px] tabular-nums text-sq-muted">{step.share}</span>}
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-sq-empty" aria-hidden>
              <div className="h-full rounded-full bg-sq-blue" style={{ width: `${step.width}%` }} />
            </div>
          </li>
        ))}
      </ol>

      {funnel.leads === 0 ? (
        <p className="text-[14px] text-sq-secondary">За цей період заявок не було.</p>
      ) : (
        <div className="space-y-1 text-[14px] text-sq-secondary">
          <p>
            {funnel.with_store > 0
              ? `Мають магазин: ${funnel.with_store}, уже продають: ${funnel.selling}.`
              : 'Жоден лід цього періоду ще не став магазином.'}
            {funnel.lost > 0 ? ` Відмовились: ${funnel.lost} (${percent(funnel.lost, funnel.leads)}).` : ''}
          </p>
          {medians.length > 0 && <p>{medians.join(' · ')}</p>}
        </div>
      )}
      {shops && <p className="text-[14px] text-sq-secondary">{shops}.</p>}

      <button
        type="button"
        aria-expanded={more}
        onClick={() => setMore((v) => !v)}
        className="text-[14px] font-semibold text-sq-blue hover:underline"
      >
        {more ? 'Згорнути' : 'Докладніше: джерела і нові магазини'}
      </button>

      {more && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Breakdown title="Звідки приходять" rows={sources.map((s) => ({ key: s.source, label: s.source, leads: s.leads, clients: s.clients }))} />
          <Breakdown
            title="Що хочуть"
            rows={interests.map((s) => ({ key: s.interest ?? '', label: interestLabel(s.interest), leads: s.leads, clients: s.clients }))}
          />
          <div className="space-y-1.5">
            <h3 className="sq-section-label">Нові магазини без продажів</h3>
            {funnel.onboarding.waiting.length === 0 ? (
              <p className="text-[14px] text-sq-secondary">
                {funnel.onboarding.opened === 0 ? 'За цей період магазинів не відкривали.' : 'Усі нові магазини вже продають.'}
              </p>
            ) : (
              <ul className="space-y-1 text-[14px]">
                {funnel.onboarding.waiting.map((s) => (
                  <li key={s.id} className="flex items-baseline justify-between gap-3">
                    <Link to={`${SUPER_STORES}/${s.id}`} className="min-w-0 truncate font-semibold text-sq-blue hover:underline">
                      {s.name}
                    </Link>
                    <span className="shrink-0 tabular-nums text-sq-secondary">{s.days === 0 ? 'відкрито сьогодні' : daysText(s.days)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ key: string; label: string; leads: number; clients: number }> }) {
  return (
    <div className="space-y-1.5">
      <h3 className="sq-section-label">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-[14px] text-sq-secondary">Немає даних.</p>
      ) : (
        <table className="w-full text-[14px]">
          <thead>
            <tr className="text-left text-[13px] text-sq-muted">
              <th className="pb-1 font-medium" />
              <th className="pb-1 text-right font-medium">Заявок</th>
              <th className="pb-1 pl-3 text-right font-medium">Клієнтів</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-0.5 pr-2 text-sq-text">{r.label}</td>
                <td className="py-0.5 text-right tabular-nums text-sq-secondary">{r.leads}</td>
                <td className="py-0.5 pl-3 text-right tabular-nums text-sq-secondary">
                  {r.clients}
                  {r.clients > 0 && <span className="text-sq-muted"> · {percent(r.clients, r.leads)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
