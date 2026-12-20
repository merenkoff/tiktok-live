// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  clean,
  days,
  labels,
  nick,
  normalize,
  profileNick,
  sections,
  shopDay,
  validNick,
  type Content,
  type Live,
  type Section,
} from '../lib/storefront';
import type { useStorefrontContent } from '../lib/useStorefrontContent';

type Editor = ReturnType<typeof useStorefrontContent>;
const hint = 'text-[13px] text-sq-muted';
const action = 'min-h-[44px] text-[14px] font-semibold text-sq-blue';
const places: Record<Section, string> = {
  hero: 'Угорі головної сторінки, коли немає ефіру.',
  announcement: 'Один рядок під обкладинкою на головній.',
  about: 'Окремий блок на головній. Залиште порожній рядок між абзацами.',
  live: 'Кнопка TikTok і час ефірів на головній. Час початку сам по собі не вмикає ефір.',
  dispatch_days: 'У картці товару й на сторінці доставки.',
};

function roomUrl(live: Live, profile: string) {
  const room = live.selected || (live.primary ? nick(live.primary) : profileNick(profile));
  return validNick(room) ? 'https://www.tiktok.com/@' + room + '/live' : '';
}

function Summary({ data, profile, today }: { data: Content; profile: string; today: string }) {
  const { hero, announcement, about, live, dispatch_days } = data;
  return (
    <div className="space-y-2 whitespace-pre-wrap break-words text-[14px]">
      {hero && (
        <div>
          <strong className="text-sq-heading">{hero.title}</strong>
          {hero.intro && <p>{hero.intro}</p>}
        </div>
      )}
      {announcement && <p className="border-l-2 border-sq-divider pl-3">{announcement}</p>}
      {about && <p>{about}</p>}
      {live && (
        <div>
          <p>{roomUrl(live, profile) || 'Без кнопки ефіру'}</p>
          <p>
            Основний: {live.primary || profileNick(profile) || 'не задано'}
            {!live.primary && ' (з контактів)'}
          </p>
          {live.backups?.length ? <p>Резервні: {live.backups.join(', ')}</p> : null}
          {live.cancelled_on && live.cancelled_on >= today && <p>Без ефіру {live.cancelled_on}</p>}
          {live.weekly?.map(({ day, time }) => (
            <p key={day}>
              {days[day - 1]} · {time}
            </p>
          ))}
        </div>
      )}
      {dispatch_days && <p>Відправлення: {dispatch_days.map((d) => days[d - 1]).join(', ')}</p>}
    </div>
  );
}

function TextField({
  name,
  label,
  value = '',
  limit,
  error,
  onEdit,
}: {
  name: string;
  label: string;
  value?: string;
  limit: number;
  error?: string;
  onEdit: (text: string) => void;
}) {
  const props = {
    'aria-label': label,
    'aria-invalid': !!error,
    'data-field': name,
    value,
    className: 'sq-input w-full',
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onEdit(event.target.value),
  };
  return (
    <label className="block">
      <span className="mb-1 flex justify-between gap-2 text-[14px]">
        {label}
        <span className={hint}>
          {[...(name.startsWith('live.') ? nick(value) : clean(value))].length}/{limit}
        </span>
      </span>
      {name === 'about' ? <textarea {...props} rows={6} /> : <input {...props} />}
      {error && <span className="text-[13px] text-sq-danger">{error}</span>}
    </label>
  );
}

function Broadcast({ editor, profile, today }: { editor: Editor; profile: string; today: string }) {
  const { draft, issues, saved } = editor;
  const live = draft.live ?? {};
  const weekly = live.weekly ?? [];
  const backups = live.backups ?? [];
  const edit = (patch: Live) => editor.edit({ live: { ...live, ...patch } });
  const url = roomUrl(live, profile);
  const selected = live.selected?.toLowerCase() ?? '';
  const options = [
    ...new Set(
      backups
        .map(nick)
        .filter(validNick)
        .map((n) => n.toLowerCase())
    ),
  ];
  return (
    <>
      <TextField
        name="live.primary"
        label="Основний нік TikTok"
        value={live.primary}
        limit={24}
        error={issues['live.primary']}
        onEdit={(primary) => edit({ primary })}
      />
      <p className={hint}>
        {live.primary
          ? 'Для ефірів використаємо цей нік.'
          : 'З контактів: ' + (profileNick(profile) ? '@' + profileNick(profile) : 'нік не задано')}
      </p>
      {[0, 1].map((i) => (
        <TextField
          key={i}
          name={'live.backups[' + i + ']'}
          label={'Резервний нік ' + (i + 1)}
          value={backups[i]}
          limit={24}
          error={issues['live.backups[' + i + ']']}
          onEdit={(value) => {
            const next = [backups[0] ?? '', backups[1] ?? ''];
            next[i] = value;
            edit({ backups: next });
          }}
        />
      ))}
      <label className="block text-[14px]">
        Куди веде кнопка ефіру
        <select
          className="sq-input w-full"
          aria-label="Куди веде кнопка ефіру"
          data-field="live.selected"
          value={selected}
          onChange={(e) => edit({ selected: e.target.value })}
        >
          <option value="">Основний</option>
          {issues['live.selected'] && (
            <option disabled value={selected}>
              Оберіть акаунт
            </option>
          )}
          {options.map((n) => (
            <option key={n} value={n}>
              @{n}
            </option>
          ))}
        </select>
      </label>
      {issues['live.selected'] ? (
        <p className="text-sq-danger">{issues['live.selected']}</p>
      ) : (
        <p className={hint}>{url || 'Без адреси кнопки не буде.'}</p>
      )}
      <h4 className="font-semibold">Щотижня · {saved?.timezone}</h4>
      {days.map((dayName, i) => {
        const day = i + 1;
        const slot = weekly.find((s) => s.day === day);
        const rest = weekly.filter((s) => s.day !== day);
        const update = (time: string) => edit({ weekly: [...rest, { day, time }] });
        return (
          <div key={day}>
            <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!!slot}
                  aria-label={'Ефір · ' + dayName}
                  onChange={() => (slot ? edit({ weekly: rest }) : update(''))}
                />
                {dayName}
              </label>
              {slot && (
                <input
                  type="time"
                  data-field={'time' + day}
                  aria-label={'Час · ' + dayName}
                  className="sq-input max-w-[140px]"
                  value={slot.time}
                  onChange={(e) => update(e.target.value)}
                />
              )}
            </div>
            {issues['time' + day] && <p className="text-sq-danger">{issues['time' + day]}</p>}
          </div>
        );
      })}
      {today ? (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={live.cancelled_on === today}
            onChange={(e) => edit({ cancelled_on: e.target.checked ? today : undefined })}
          />
          Сьогодні ефіру не буде ({today})
        </label>
      ) : (
        <p className={hint}>Невідома часова зона. Скасування на сьогодні недоступне.</p>
      )}
    </>
  );
}

export function StorefrontSection({
  content,
  enabled,
  profile,
  savedProfile,
  busy,
}: {
  content: Editor;
  enabled: boolean;
  profile: string;
  savedProfile: string;
  busy: boolean;
}) {
  const { saved, draft, edit, issues, invalid, conflict, changes, uncertain } = content;
  const root = useRef<HTMLElement>(null);
  const timezone = saved?.timezone;
  const [today, setToday] = useState('');
  useEffect(() => {
    if (!timezone) return;
    const refresh = () => setToday(shopDay(timezone));
    refresh();
    // Recheck at the minute boundary, including after sleep or switching tabs.
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          refresh();
          schedule();
        },
        60000 - (Date.now() % 60000)
      );
    };
    schedule();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [timezone]);
  useEffect(() => {
    if (busy || !root.current) return;
    if (conflict) root.current.querySelector<HTMLElement>('[data-compare]')?.focus();
    else if (invalid) {
      const field = Array.from(root.current.querySelectorAll<HTMLElement>('[data-field]')).find(
        (el) => el.dataset.field === invalid
      );
      const block = field?.closest('details');
      if (block) block.open = true;
      field?.focus();
    }
  }, [invalid, conflict, busy]);

  if (!saved)
    return (
      <section className="sq-card p-4">
        {content.loadError ? (
          <>
            <p role="alert">{content.loadError}</p>
            <button type="button" className={action} onClick={content.reload}>
              Повторити
            </button>
          </>
        ) : (
          <p>Завантаження вмісту вітрини…</p>
        )}
      </section>
    );

  const preview = normalize(draft);
  function block(key: Section, children: ReactNode) {
    return (
      <details className="border-t border-sq-divider">
        <summary className="cursor-pointer py-3 font-semibold text-sq-heading">
          {labels[key]}{' '}
          {key in changes && <span className={hint}>{changes[key] === null ? '· буде прибрано' : '· змінено'}</span>}
        </summary>
        <div className="space-y-3 pb-2">
          <p className={hint}>{places[key]}</p>
          {children}
          <button type="button" className={action} disabled={!draft[key]} onClick={() => edit({ [key]: undefined })}>
            {key === 'hero' ? 'Повернути стандартний вигляд' : 'Прибрати'}
          </button>
        </div>
      </details>
    );
  }
  return (
    <section ref={root} className="sq-card space-y-3 break-words p-4">
      <h2 className="font-semibold text-sq-heading">Вміст вітрини</h2>
      <p className={hint}>Показ залежить від шаблону сайту. Зміни й очищення діють після збереження.</p>
      {!enabled && <p className="text-[14px]">Сайт вимкнено. Зміни буде видно після ввімкнення.</p>}
      {conflict && (
        <div data-compare tabIndex={-1} className="space-y-3 rounded-xl border border-sq-divider p-3">
          <h3 className="font-semibold">Порівняйте зміни</h3>
          {sections
            .filter((key) => key in changes)
            .map((key) => (
              <div key={key}>
                <h4 className="font-semibold">{labels[key]}</h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[conflict.storefront, preview].map((value, i) => (
                    <div key={i} className="min-w-0">
                      <p className={hint}>{i ? 'Ваш варіант' : 'Збережено'}</p>
                      {value[key] ? (
                        <Summary data={{ [key]: value[key] }} profile={i === 0 ? savedProfile : profile} today={today} />
                      ) : (
                        'Порожньо'
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          <p className={hint}>Інші блоки залишаться як на сервері. Перевірте чернетку й збережіть її ще раз.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={action} onClick={() => content.resolve(false)}>
              Взяти збережене
            </button>
            <button type="button" className={action} onClick={() => content.resolve(true)}>
              Залишити мої зміни
            </button>
          </div>
        </div>
      )}
      <fieldset className="min-w-0" disabled={!!conflict || uncertain}>
        {block(
          'hero',
          <>
            <TextField
              name="hero.title"
              label="Заголовок обкладинки"
              limit={80}
              value={draft.hero?.title}
              error={issues['hero.title']}
              onEdit={(title) => edit({ hero: { ...draft.hero, title } })}
            />
            <TextField
              name="hero.intro"
              label="Вступ"
              limit={220}
              value={draft.hero?.intro}
              error={issues['hero.intro']}
              onEdit={(intro) => edit({ hero: { title: draft.hero?.title ?? '', intro } })}
            />
          </>
        )}
        {block(
          'announcement',
          <TextField
            name="announcement"
            label="Текст оголошення"
            limit={160}
            value={draft.announcement}
            error={issues.announcement}
            onEdit={(announcement) => edit({ announcement })}
          />
        )}
        {block(
          'about',
          <TextField
            name="about"
            label="Розповідь про магазин"
            limit={2000}
            value={draft.about}
            error={issues.about}
            onEdit={(about) => edit({ about })}
          />
        )}
        {block('live', <Broadcast editor={content} profile={profile} today={today} />)}
        {block(
          'dispatch_days',
          <>
            {days.map((name, i) => {
              const list = draft.dispatch_days ?? [];
              return (
                <label key={name} className="flex min-h-[44px] items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={'Відправлення · ' + name}
                    checked={list.includes(i + 1)}
                    onChange={(e) =>
                      edit({ dispatch_days: e.target.checked ? [...list, i + 1] : list.filter((d) => d !== i + 1) })
                    }
                  />
                  {name}
                </label>
              );
            })}
            {!preview.dispatch_days && <p className={hint}>Без вибраних днів сайт не обіцятиме дату відправлення.</p>}
          </>
        )}
      </fieldset>
      <details className="rounded-xl border border-sq-divider px-3">
        <summary className="cursor-pointer py-3 font-semibold text-sq-heading">Попередній перегляд</summary>
        <div className="pb-3">
          {Object.keys(issues).length ? (
            <p>Виправте помилки для перегляду.</p>
          ) : (
            <>
              {!preview.hero && <p className={hint}>Стандартна обкладинка</p>}
              <Summary data={preview} profile={profile} today={today} />
            </>
          )}
        </div>
      </details>
    </section>
  );
}
