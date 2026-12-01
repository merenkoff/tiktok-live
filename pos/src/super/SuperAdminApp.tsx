// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { FormEvent, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppIcon } from '../components/AppIcon';
import { Dialog } from '../modules/products/components/Dialog';
import { getSuperToken, superApi, superErrorText } from './superApi';
import { OverviewPage } from './OverviewPage';
import { StoresPage } from './StoresPage';
import { StorePage } from './StorePage';
import { StoreGroupPage } from './StoreGroupPage';
import { StoreGroupsPage } from './StoreGroupsPage';
import { AuditPage } from './AuditPage';
import { KitchensPage } from './KitchensPage';
import { ModulePage } from './ModulePage';
import { ModulesPage } from './ModulesPage';
import { LeadsPage } from './LeadsPage';
import { LicensesPage } from './LicensesPage';
import { MenuScansPage } from './MenuScansPage';
import { PrintersPage } from './PrintersPage';
import { BillingPage } from './BillingPage';
import { DevicesPage } from './DevicesPage';
import { useDeviceFleet } from './shell/useDeviceFleet';
import { SuperLayout } from './shell/SuperLayout';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { Button } from './ui/Button';
import { INPUT } from './ui/classes';
import { Field } from './ui/Field';

/**
 * `out` — nobody is signed in; `in` — a session; `expired` — a session whose
 * token the server stopped accepting while a page was open.
 */
type Phase = 'out' | 'in' | 'expired';

/**
 * `/super` — the cross-store admin (TechDocs/POS_SUPER_ADMIN.md, and its
 * redesign TechDocs/POS_SUPER_ADMIN_V2.md). Web shell only, mounted outside
 * the store-session guard: it is opened by whoever holds `POS_SUPER_PASSWORD`,
 * not by an owner of any one store.
 *
 * Every section has its own address, so a link or a reload lands where it
 * was: «Огляд» (`/super`), «Магазини» (`/super/stores`) and a store's own page
 * (`/super/stores/:id`), «Ліди», «Модулі та релізи», «Принтери», «Ліцензії»,
 * «QR-меню».
 */
export function SuperAdminApp() {
  const [phase, setPhase] = useState<Phase>(() => (getSuperToken() ? 'in' : 'out'));

  // A 401 with a page open is not «show the login form»: that unmounted the
  // page and took a half-edited store with it. The page stays, a dialog asks
  // for the password over it, and the edit is still there afterwards.
  useEffect(() => superApi.onUnauthorized(() => setPhase((p) => (p === 'in' ? 'expired' : p))), []);

  function logout() {
    superApi.logout();
    useSuperStores.getState().reset();
    useModuleCatalog.getState().reset();
    useKitchenNetwork.getState().reset();
    useDeviceFleet.getState().reset();
    setPhase('out');
  }

  if (phase === 'out') return <SuperLoginForm onDone={() => setPhase('in')} />;
  return (
    <SuperLayout onLogout={logout}>
      <Routes>
        <Route index element={<OverviewPage />} />
        <Route path="stores" element={<StoresPage />} />
        <Route path="stores/:id" element={<StorePage />} />
        <Route path="store-groups" element={<StoreGroupsPage />} />
        <Route path="store-groups/:id" element={<StoreGroupPage />} />
        <Route path="kitchens" element={<KitchensPage />} />
        <Route path="modules" element={<ModulesPage />} />
        <Route path="modules/:id" element={<ModulePage />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="licenses" element={<LicensesPage />} />
        <Route path="menu-scans" element={<MenuScansPage />} />
        <Route path="printers" element={<PrintersPage />} />
        <Route path="devices" element={<DevicesPage />} />
        <Route path="billing" element={<BillingPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/super" replace />} />
      </Routes>
      {phase === 'expired' && (
        <ReloginDialog
          onDone={() => {
            setPhase('in');
            void useSuperStores.getState().load(true);
          }}
          onLogout={logout}
        />
      )}
    </SuperLayout>
  );
}

function usePasswordLogin(onDone: () => void) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await superApi.login(password);
      setPassword('');
      onDone();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return { password, setPassword, busy, error, submit };
}

function SuperLoginForm({ onDone }: { onDone: () => void }) {
  const { password, setPassword, busy, error, submit } = usePasswordLogin(onDone);
  return (
    <div className="grid min-h-screen place-items-center bg-sq-bg px-4 font-sans">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-5 rounded-card bg-white p-7 shadow-card">
        <div className="flex items-center gap-3">
          <AppIcon size={44} className="shrink-0" />
          <div>
            <h1 className="text-[19px] font-bold text-sq-heading">Супер-адмін</h1>
            <p className="text-[13px] text-sq-muted">The Live Shop · усі магазини</p>
          </div>
        </div>
        <Field label="Пароль" hint="Той, що у змінній POS_SUPER_PASSWORD на сервері.">
          <input
            type="password"
            aria-label="Пароль"
            autoFocus
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={INPUT}
          />
        </Field>
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={busy || !password} className="w-full">
          {busy ? 'Вхід…' : 'Увійти'}
        </Button>
      </form>
    </div>
  );
}

/** The password, asked over the page that was open when the session ended. */
function ReloginDialog({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const { password, setPassword, busy, error, submit } = usePasswordLogin(onDone);
  return (
    <Dialog
      title="Сесія закінчилась"
      description="Увійдіть ще раз — сторінка й усе, що ви на ній набрали, лишаться на місці."
      size="sm"
      testId="super-relogin"
      // Escape and a click beside the dialog must not sign the operator out
      // and take the page with them — leaving is the button that says so.
      onClose={() => undefined}
      onSubmit={(e) => void submit(e)}
      footer={
        <>
          <Button onClick={onLogout} disabled={busy}>
            Вийти
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !password}>
            {busy ? 'Вхід…' : 'Увійти'}
          </Button>
        </>
      }
    >
      <Field label="Пароль">
        <input
          type="password"
          aria-label="Пароль"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={INPUT}
        />
      </Field>
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
