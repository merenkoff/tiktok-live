// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Ported from `admin/src/pages/SessionPage.tsx`, minus its `<Header>` and
// full-page chrome — inside the POS shell the host layout (`CashierLayout` /
// `AdminLayout`) already provides those — plus the states that only exist here:
// the POS→LIVE token bridge resolving, and a store that isn't connected to a
// TikTok account yet.
//
// Since ЕФ3 (TechDocs/POS_LIVE_DESK.md §6.1) the screen is the broadcast desk:
// «Зараз у кадрі» with its sizes and what is free, the claims the chat made with
// one action each, and the whole chat with «+» beside every comment. A shell
// without `api.posRequest`, or a server without the desk's routes, gets the
// feed it had before (`LegacyDesk`). Below a laptop's width the same desk is
// one column for one hand (ЕФ3-Б, `PhoneDesk`): the frame, the three newest
// claims drawn large, the rest a tap away. Since ЕФ4 the same screen has two
// more views beside the desk, chosen by `?view=`: «Підготовка» (the list of
// goods for the next broadcast, §6.2) and «Розбір» (who took what, §6.3).

import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePosShell } from '../lib/hostPlatform';
import { useLiveAuth } from '../hooks/useLiveAuth';
import { useLiveLogs } from '../hooks/useLiveLogs';
import { useLiveSession } from '../hooks/useLiveSession';
import { useLiveDesk } from '../hooks/useLiveDesk';
import { useFrame, useFrameSync } from '../hooks/useFrame';
import { useDeskChime } from '../hooks/useDeskChime';
import { useClaimChoices } from '../hooks/useClaimChoices';
import { useIsWide } from '../hooks/useIsWide';
import { deskTotals, elapsed, money } from '../lib/deskWords';
import { deskApi, deskError } from '../lib/deskApi';
import { LiveLogs } from '../components/LiveLogs';
import { SessionControl } from '../components/SessionControl';
import { SupportCode } from '../components/SupportCode';
import { FramePanel } from '../components/FramePanel';
import { ClaimsPanel } from '../components/ClaimsPanel';
import { ChatPanel } from '../components/ChatPanel';
import { PhoneDesk } from '../components/PhoneDesk';
import { ReviewView } from '../components/ReviewView';
import { PrepView } from '../components/PrepView';
import { useReview } from '../hooks/useReview';
import { useCarts, type Carts } from '../hooks/useCarts';
import { CartsView } from '../components/CartsView';
import { usePrepList } from '../hooks/usePrepList';
import type { LiveBuyerRef, SessionLog } from '../types';
import type { LiveDiagnostic, LiveFailureReason } from '../lib/diagnostics';
import { AlertTriangle, Download, MessageCircle, ShoppingBag, Video, WifiOff, Wrench, type Glyph } from '@pos/platform/ui';

/**
 * What to tell the operator per failure, keyed by reason so the copy and the
 * support code can't drift apart. Each one names WHO has to act — the point of
 * the whole diagnostic: a cashier should not be told to "check the connection"
 * when the actual fix is an app update or a call to us.
 *
 * `not_configured` is absent on purpose: it has its own screen below, because
 * it is an errand for the store owner rather than a fault.
 */
const FAILURE_COPY: Record<Exclude<LiveFailureReason, 'not_configured'>, {
  icon: Glyph;
  title: string;
  body: string;
}> = {
  host_too_old: {
    icon: Download,
    title: 'Застосунок каси застарів для модуля ефіру',
    body: 'Оновіть застосунок до останньої версії. Якщо після оновлення нічого не змінилось — передайте код нижче в підтримку.',
  },
  server_missing_bridge: {
    icon: Wrench,
    title: 'Сервер не підтримує модуль ефіру',
    body: 'Схоже, сервер магазину ще не оновлено. Передайте код нижче в підтримку — оновлення на нашому боці.',
  },
  server_error: {
    icon: AlertTriangle,
    title: 'Сервер відповів помилкою',
    body: 'Спробуйте ще раз. Якщо помилка повторюється — передайте код нижче в підтримку.',
  },
  network: {
    icon: WifiOff,
    title: 'Немає зʼєднання з сервером',
    body: 'Модуль ефіру працює лише онлайн. Перевірте інтернет і спробуйте ще раз.',
  },
  unknown: {
    icon: AlertTriangle,
    title: 'Не вдалося підключитися до TikTok LIVE',
    body: 'Спробуйте ще раз. Якщо помилка повторюється — передайте код нижче в підтримку.',
  },
};

function formatDuration(startedAt: string): string {
  const diff = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

export function LiveDeskPage() {
  const shell = usePosShell();
  const { status, username, diagnostic, refresh } = useLiveAuth();
  const ready = status === 'ready';
  const live = useLiveSession(ready);
  const desk = useLiveDesk(ready);
  const frameState = useFrame(desk.desk?.store_id ?? null, ready && desk.desk !== null);
  const reloadFrame = frameState.reload;
  const framePick = frameState.pick;
  const onDeskFrame = desk.onDeskFrame;
  const [params, setParams] = useSearchParams();
  const view = viewOf(params.get('view'));
  const review = useReview(ready && desk.unavailable === null && view === 'review');
  const carts = useCarts(ready && desk.unavailable === null && view === 'carts');
  const prep = usePrepList(desk.desk?.store_id ?? null, ready && desk.desk !== null);
  const placeInReview = review.place;
  const { logs, isConnected, reconnect } = useLiveLogs(ready, {
    onConnected: desk.refresh,
    onDeskFrame: (frame) => {
      onDeskFrame(frame);
      if (frame.type === 'liveClaim' && (desk.desk?.store_id === undefined || frame.storeId === desk.desk.store_id)) {
        placeInReview(frame.claim);
      }
      // A claim of the product in the frame changes what is free there.
      if (frame.type === 'liveClaim' && frame.claim.product && frame.claim.product.id === framePick?.productId) {
        reloadFrame();
      }
    },
  });

  if (status === 'loading') {
    return <CenteredCard title="Підключення до TikTok LIVE…" />;
  }

  if (status === 'not-configured') {
    return (
      <CenteredCard
        icon={Video}
        title="Магазин не під’єднано до TikTok LIVE"
        body={
          shell === 'web'
            ? 'Вкажіть нікнейм TikTok-акаунта в Налаштуваннях магазину — після цього ефір буде доступний і в касі, і в адмінці.'
            : 'Власник має вказати нікнейм TikTok-акаунта в Налаштуваннях магазину у веб-адмінці.'
        }
        action={{ label: 'Спробувати ще раз', onClick: refresh }}
        diagnostic={diagnostic}
      />
    );
  }

  if (status === 'error') {
    const copy = FAILURE_COPY[
      (diagnostic?.reason as Exclude<LiveFailureReason, 'not_configured'>) ?? 'unknown'
    ] ?? FAILURE_COPY.unknown;
    return (
      <CenteredCard
        icon={copy.icon}
        title={copy.title}
        body={copy.body}
        action={{ label: 'Спробувати ще раз', onClick: refresh }}
        diagnostic={diagnostic}
      />
    );
  }

  if (desk.unavailable) {
    return (
      <LegacyDesk
        username={username}
        live={live}
        logs={logs}
        isConnected={isConnected}
        reconnect={reconnect}
        notice={
          desk.unavailable === 'host'
            ? 'Пульт із заявками потребує новішої версії каси — оновіть застосунок. Поки що — стрічка ефіру.'
            : null
        }
      />
    );
  }

  return (
    <DeskScreen
      username={username}
      live={live}
      desk={desk}
      frameState={frameState}
      logs={logs}
      isConnected={isConnected}
      reconnect={reconnect}
      view={view}
      onView={(next) => setParams(next === 'desk' ? {} : { view: next })}
      review={review}
      prep={prep}
      carts={carts}
    />
  );
}

type DeskView = 'desk' | 'prep' | 'review' | 'carts';

function viewOf(raw: string | null): DeskView {
  return raw === 'prep' || raw === 'review' || raw === 'carts' ? raw : 'desk';
}

const VIEWS: Array<{ id: DeskView; label: string }> = [
  { id: 'desk', label: 'Пульт' },
  { id: 'prep', label: 'Підготовка' },
  { id: 'review', label: 'Розбір' },
  // ЕФ10: every buyer's cart, the till's included (TechDocs/POS_LIVE_DESK.md §21.3).
  { id: 'carts', label: 'Кошики' },
];

function ViewTabs({ view, onView, block }: { view: DeskView; onView: (v: DeskView) => void; block?: boolean }) {
  return (
    <div className={`${block ? 'grid w-full grid-cols-4' : 'inline-flex'} rounded-sq bg-sq-sidebar p-0.5`} role="tablist" data-testid="desk-views">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          role="tab"
          aria-selected={view === v.id}
          onClick={() => onView(v.id)}
          className={`h-9 rounded-[8px] px-3 text-[15px] font-medium ${
            view === v.id ? 'bg-white text-sq-heading shadow-card' : 'text-sq-secondary'
          }`}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

type LiveState = ReturnType<typeof useLiveSession>;

function DeskScreen({
  username,
  live,
  desk,
  frameState,
  logs,
  isConnected,
  reconnect,
  view,
  onView,
  review,
  prep,
  carts,
}: {
  username: string | null;
  live: LiveState;
  desk: ReturnType<typeof useLiveDesk>;
  frameState: ReturnType<typeof useFrame>;
  logs: SessionLog[];
  isConnected: boolean;
  reconnect: () => void;
  view: DeskView;
  onView: (view: DeskView) => void;
  review: ReturnType<typeof useReview>;
  prep: ReturnType<typeof usePrepList>;
  carts: Carts;
}) {
  const claims = desk.desk?.claims ?? [];
  const broadcast = desk.desk?.broadcast ?? null;
  const totals = deskTotals(claims);
  const chime = useDeskChime(desk.arrival);
  const choicesOf = useClaimChoices(claims, desk.arrival?.seq ?? 0);
  const [now, setNow] = useState(() => Date.now());
  const onAir = broadcast?.live ?? false;
  const wide = useIsWide();

  useEffect(() => {
    if (!onAir) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [onAir]);

  const emptyText = live.isActive && !broadcast
    ? 'Ефір іде без каталогу: у магазині ще немає кодів продажу. Додайте їх на картці товару («Коди продажу (ефір)») — і заявки з чату з’являться тут.'
    : 'Заявки з’являться тут, щойно покупці напишуть код товару й розмір — наприклад, «A12 98».';

  // Every write reads the frame again: what is free there is what changed.
  const after = (failed: string | null) => {
    if (!failed) frameState.reload();
    return failed;
  };
  const onChoose = async (id: number, variantId: number) => after(await desk.chooseVariant(id, variantId));
  const onCancel = async (id: number) => after(await desk.cancel(id));
  const onAdd = async (buyer: LiveBuyerRef, variantId: number, comment?: string) =>
    after(await desk.add(buyer, variantId, comment));
  // ЕФ8: a buyer's marks move holds — the desk and the frame are read again.
  const onMark = async (buyerId: number, marks: { first_paid?: boolean; blocked?: boolean }) => {
    try {
      await deskApi.marks(buyerId, marks);
      desk.refresh();
      frameState.reload();
      return null;
    } catch (e) {
      return deskError(e);
    }
  };
  // ЕФ8, П3 as an option: the server learns what is in the frame, so a «беру»
  // without a code can go to it.
  useFrameSync(
    frameState.pick,
    frameState.restored,
    onAir && desk.desk?.settings.frame_claims === true,
    broadcast?.id ?? null,
    broadcast?.frame
  );
  const holdText = holdWords(desk.desk?.settings.hold_minutes ?? 0);

  const statusPill = (
    <span
      className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold ${
        onAir ? 'bg-[#FF3D7A]/10 text-[#D8215F]' : 'ring-1 ring-inset ring-sq-divider text-sq-secondary'
      }`}
      data-testid="session-status"
    >
      <span aria-hidden className={`h-2 w-2 rounded-full ${onAir ? 'bg-[#FF3D7A]' : 'bg-sq-muted'}`} />
      {onAir && broadcast
        ? `В ефірі ${elapsed(broadcast.started_at, now)}`
        : live.isActive
          ? 'Активна'
          : 'Зупинена'}
    </span>
  );

  const totalsLine = (
    <span className="text-[15px] text-sq-secondary" data-testid="desk-totals">
      Взято <b className="text-sq-heading tabular-nums">{totals.held}</b>
      {totals.heldCents > 0 && <> · <b className="text-sq-heading tabular-nums">{money(totals.heldCents)}</b></>}
      {totals.queue > 0 && <> · черга {totals.queue}</>}
      {totals.action > 0 && (
        <>
          {' · '}
          <b className="text-sq-danger">{wide ? `потребують дії ${totals.action}` : `дія ${totals.action}`}</b>
        </>
      )}
    </span>
  );

  const soundButton = (
    <button
      type="button"
      onClick={chime.toggle}
      aria-pressed={chime.on}
      className={`min-h-9 rounded-sq px-3 text-sm font-medium ring-1 ring-inset ring-sq-divider hover:bg-white ${
        chime.on ? 'text-sq-secondary' : 'text-sq-muted'
      }`}
    >
      {wide ? (chime.on ? 'Звук увімкнено' : 'Звук вимкнено') : chime.on ? 'Звук' : 'Без звуку'}
    </button>
  );

  const connection = (
    <div className="space-y-1">
      <p className="text-sm text-sq-secondary">
        {username ? `Акаунт @${username} · ` : ''}
        Зв’язок:{' '}
        <span className={isConnected ? 'text-sq-success-ink' : 'text-sq-danger'}>
          {isConnected ? 'наживо' : 'немає'}
        </span>
        {!isConnected && (
          <button type="button" onClick={reconnect} className="ml-2 font-medium text-sq-blue hover:underline">
            Перепідключити
          </button>
        )}
        {broadcast && !broadcast.live && broadcast.ended_at && (
          <>
            {' '}· ефір закінчився о {new Date(broadcast.ended_at).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}, броні тримаються ще {holdText}
            {' · '}
            <button
              type="button"
              onClick={() => onView('review')}
              className="font-medium text-sq-blue hover:underline"
              data-testid="desk-to-review"
            >
              Розібрати ефір
            </button>
          </>
        )}
      </p>
      {live.actionError && <p className="text-sm text-sq-danger">{live.actionError}</p>}
      {desk.loadError && <p className="text-sm text-sq-danger">{desk.loadError}</p>}
    </div>
  );

  const framePanel = (
    <FramePanel
      frame={frameState.frame}
      pick={frameState.pick}
      error={frameState.error}
      onShow={frameState.show}
      dense={!wide}
      prepared={prep.list}
    />
  );

  if (view !== 'desk') {
    return (
      <div
        className="flex-1 min-h-0 overflow-auto bg-sq-bg text-sq-text"
        data-testid="live-desk"
        data-layout={wide ? 'laptop' : 'phone'}
        data-view={view}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-7">
          {wide && (
            <div className="flex items-center gap-3">
              <Video size={24} className="shrink-0" />
              <h1 className="text-2xl font-bold text-sq-heading">Прямий ефір</h1>
            </div>
          )}
          {statusPill}
          <span className={wide ? 'ml-auto' : 'w-full'}>
            <ViewTabs view={view} onView={onView} block={!wide} />
          </span>
        </div>
        <div className="animate-fade-up px-4 pb-8 md:px-7">
          {view === 'review' ? (
            <ReviewView review={review} large={!wide} />
          ) : view === 'carts' ? (
            <CartsView carts={carts} />
          ) : (
            <PrepView
              prep={prep}
              pick={frameState.pick}
              reserveUrl={desk.desk?.reserve_url ?? null}
              onShow={(pick) => {
                frameState.show(pick);
                onView('desk');
              }}
            />
          )}
        </div>
      </div>
    );
  }

  if (!wide) {
    return (
      <PhoneDesk
        bar={
          <>
            {statusPill}
            {totalsLine}
            <span className="ml-auto">{soundButton}</span>
          </>
        }
        status={connection}
        tabs={<ViewTabs view={view} onView={onView} block />}
        frame={framePanel}
        isActive={live.isActive}
        start={
          <SessionControl
            isActive={false}
            onStart={() => void live.start()}
            onStop={() => void live.stop()}
            isStarting={live.isStarting}
            isStopping={live.isStopping}
            block
          />
        }
        isStopping={live.isStopping}
        onStop={() => void live.stop()}
        holdText={holdText}
        claims={claims}
        frameData={frameState.frame}
        choicesOf={choicesOf}
        busy={desk.busy}
        onChoose={onChoose}
        onCancel={onCancel}
        onMark={onMark}
        onAdd={onAdd}
        logs={logs}
        emptyText={emptyText}
      />
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-auto bg-sq-bg text-sq-text" data-testid="live-desk" data-layout="laptop">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-7">
        <div className="flex items-center gap-3">
          <Video size={24} className="shrink-0" />
          <h1 className="text-2xl font-bold text-sq-heading">Прямий ефір</h1>
        </div>
        {statusPill}
        {totalsLine}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <ViewTabs view={view} onView={onView} />
          {soundButton}
          <SessionControl
            isActive={live.isActive}
            onStart={() => void live.start()}
            onStop={() => void live.stop()}
            isStarting={live.isStarting}
            isStopping={live.isStopping}
          />
        </div>
      </div>

      <div className="px-4 md:px-7">{connection}</div>

      <div className="animate-fade-up grid gap-5 px-4 pb-6 pt-4 md:px-7 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        {/* On a laptop the frame and the claims fill the screen and only the
            list scrolls — a long broadcast must not push the frame away. */}
        <div className="grid gap-5 lg:col-span-2 lg:h-[calc(100dvh-190px)] lg:min-h-[460px] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          {framePanel}
          <ClaimsPanel
            claims={claims}
            frame={frameState.frame}
            choicesOf={choicesOf}
            busy={desk.busy}
            onChoose={onChoose}
            onCancel={onCancel}
            onMark={onMark}
            emptyText={emptyText}
          />
        </div>
        <div className="lg:col-span-2">
          <ChatPanel logs={logs} frame={frameState.frame} onAdd={onAdd} />
        </div>
      </div>
    </div>
  );
}

/** «2 год», «90 хв» — how long a hold lasts after the broadcast. */
function holdWords(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} год`;
  return `${minutes} хв`;
}

/**
 * The feed as it was before the desk (ЕФ3): for a shell without `api.posRequest`
 * or a server without the desk's routes — «Старт / Стоп» and the log still work.
 */
function LegacyDesk({
  username,
  live,
  logs,
  isConnected,
  reconnect,
  notice,
}: {
  username: string | null;
  live: LiveState;
  logs: SessionLog[];
  isConnected: boolean;
  reconnect: () => void;
  notice: string | null;
}) {
  const {
    session,
    isActive,
    isError,
    diagnostic: pollDiagnostic,
    isStarting,
    isStopping,
    actionError,
    start,
    stop,
  } = live;
  const [duration, setDuration] = useState('00:00:00');

  const startedAt = session?.started_at ?? null;
  useEffect(() => {
    if (!isActive || !startedAt) {
      setDuration('00:00:00');
      return;
    }
    setDuration(formatDuration(startedAt));
    const timer = setInterval(() => setDuration(formatDuration(startedAt)), 1000);
    return () => clearInterval(timer);
  }, [isActive, startedAt]);

  const orderCount = logs.filter((l) => l.log_type === 'order').length;
  const commentCount = logs.filter((l) => l.log_type === 'tiktok_comment').length;
  const errorCount = logs.filter((l) => l.log_type === 'error').length;

  return (
    <div className="flex-1 min-h-0 overflow-auto bg-sq-bg text-sq-text">
      <div className="flex flex-wrap items-center gap-3 px-4 md:px-7 py-4 md:min-h-[72px]">
        <Video size={24} className="shrink-0" />
        <h1 className="text-2xl font-bold text-sq-heading">Прямий ефір</h1>
        <span
          className={`inline-flex items-center gap-1.5 h-[22px] px-2 rounded-md text-xs font-medium ${
            isActive
              ? 'bg-sq-success/10 text-sq-success-ink'
              : 'ring-1 ring-inset ring-sq-divider text-sq-secondary'
          }`}
          data-testid="session-status"
        >
          <span
            aria-hidden
            className={`h-2 w-2 flex-shrink-0 rounded-full ${isActive ? 'bg-sq-success' : 'bg-sq-muted'}`}
          />
          {isActive ? 'Активна' : 'Зупинена'}
        </span>
      </div>

      <div className="animate-fade-up space-y-5 px-4 md:px-7 pb-6">
        {notice && <p className="rounded-card bg-white px-5 py-3 text-[15px] text-sq-secondary shadow-card">{notice}</p>}
        <section className="rounded-card bg-white shadow-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <p className="text-[15px] text-sq-secondary">
              {username ? `Акаунт @${username} · ` : ''}
              WebSocket:{' '}
              <span className={isConnected ? 'text-sq-success-ink' : 'text-sq-danger'}>
                {isConnected ? 'підключено' : 'відключено'}
              </span>
            </p>

            {isActive && (
              <div className="rounded-xl bg-sq-sidebar px-[18px] py-3 text-center">
                <div className="text-[13px] font-medium text-sq-secondary">Тривалість</div>
                <div className="mt-0.5 text-[26px] font-bold leading-tight text-sq-success-ink tabular-nums">
                  {duration}
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-4 pt-5 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]">
            <SessionControl
              isActive={isActive}
              onStart={() => void start()}
              onStop={() => void stop()}
              isStarting={isStarting}
              isStopping={isStopping}
            />
            {actionError && <span className="text-sm text-red-600">{actionError}</span>}
            {isError && (
              <span className="text-sm text-sq-secondary">
                Статус ефіру недоступний — повторюємо спробу…
                {pollDiagnostic && (
                  <>
                    {' '}
                    <code
                      data-testid="live-poll-support-code"
                      className="select-all font-mono text-xs text-sq-muted"
                    >
                      {pollDiagnostic.code}
                    </code>
                  </>
                )}
              </span>
            )}
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
          <div className="flex flex-col gap-3">
            <span className="sq-section-label">Статистика ефіру</span>
            <StatCard label="Замовлень" value={orderCount} icon={ShoppingBag} />
            <StatCard label="Коментарів" value={commentCount} icon={MessageCircle} />
            <StatCard label="Помилок" value={errorCount} icon={AlertTriangle} alert={errorCount > 0} />
          </div>

          <div className="flex flex-col gap-3">
            <span className="sq-section-label">Лайв-лог</span>
            <LiveLogs logs={logs} isConnected={isConnected} onReconnect={reconnect} />
          </div>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  icon,
  alert,
}: {
  label: string;
  value: number;
  icon: Glyph;
  /** A count the operator should look at — the only figure drawn in colour. */
  alert?: boolean;
}) {
  const Icon = icon;
  return (
    <div className="flex items-center gap-3.5 rounded-card bg-white shadow-card px-[18px] py-4">
      <Icon size={24} className="shrink-0" />
      <div>
        <div className="text-[13px] font-medium text-sq-secondary">{label}</div>
        <div
          className={`text-[26px] font-bold leading-tight tabular-nums ${
            alert ? 'text-sq-danger' : 'text-sq-heading'
          }`}
        >
          {value}
        </div>
      </div>
    </div>
  );
}

function CenteredCard({
  icon,
  title,
  body,
  action,
  diagnostic,
}: {
  icon?: Glyph;
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
  diagnostic?: LiveDiagnostic | null;
}) {
  const Icon = icon;
  return (
    <div className="flex-1 min-h-0 overflow-auto bg-sq-bg grid place-items-center px-4 py-8">
      <div className="animate-fade-up w-full max-w-md rounded-card bg-white shadow-card p-8 text-center">
        {Icon && (
          <div className="mb-4 flex justify-center">
            <Icon size={48} />
          </div>
        )}
        <h2 className="text-[19px] font-bold text-sq-heading">{title}</h2>
        {body && <p className="mt-2 text-[15px] leading-relaxed text-sq-secondary">{body}</p>}
        {action && (
          <button
            type="button"
            onClick={action.onClick}
            className="pos-btn-primary mt-6 min-h-11 px-5 rounded-xl text-[15px]"
          >
            {action.label}
          </button>
        )}
        {diagnostic && <SupportCode diagnostic={diagnostic} />}
      </div>
    </div>
  );
}
