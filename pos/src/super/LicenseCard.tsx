// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { superApi, superErrorText, type SuperLicenseDetail, type SuperNoticeSettings } from './superApi';
import { CopyNoticeEditor } from './CopyNoticeEditor';
import { formatWhen } from './leadLabels';
import { DEV_HINT, devLabel, licenseTitle, originLabel, originNote } from './licenseLabels';
import { Button } from './ui/Button';
import { Drawer } from './ui/Drawer';
import { Pill } from './ui/Pill';

/**
 * One licence: the claim, the copy count against its limit, and every install
 * with the origins it ran on. The origin is what the author uses to find who
 * to contact over a copy-count breach (TechDocs/POS_LICENSING.md, phase 2F).
 * Nothing here disables a copy; the one write forgets the licence's pings —
 * for the «Без ключа» row a copy left before its `LICENSE_KEY` was set, which
 * would otherwise sit beside its real licence forever. A copy that still runs
 * pings again within a day.
 */
export function LicenseCard({
  fingerprint,
  onClose,
  onDeleted,
}: {
  fingerprint: string;
  onClose: () => void;
  /** Called after the pings are gone, so the list re-reads. */
  onDeleted?: () => void;
}) {
  const [lic, setLic] = useState<SuperLicenseDetail | null>(null);
  // The notice settings for every copy (phase 2G): what a copy of this group
  // follows where it has none of its own. Null on a server older than the
  // notice — the card then draws no notice editor at all.
  const [notice, setNotice] = useState<SuperNoticeSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await superApi.deleteLicense(fingerprint);
      onDeleted?.();
    } catch (err) {
      setError(superErrorText(err));
      setDeleting(false);
      setConfirming(false);
    }
  };

  useEffect(() => {
    let alive = true;
    setLic(null);
    superApi
      .getLicense(fingerprint)
      .then((d) => alive && setLic(d))
      .catch((err) => alive && setError(superErrorText(err)));
    superApi
      .getLicenseNotice()
      .then((settings) => alive && setNotice(settings))
      .catch(() => alive && setNotice(null));
    return () => {
      alive = false;
    };
  }, [fingerprint]);

  return (
    <Drawer
      label="Ліцензія"
      title={lic ? licenseTitle(lic) : 'Ліцензія'}
      onClose={onClose}
      subtitle={
        lic && (
          <>
            {lic.plan ? `${lic.plan} · ` : ''}
            копій: {lic.installs}
            {lic.instance_limit != null && ` з ${lic.instance_limit}`} · пінгів: {lic.total_pings}
            {lic.fingerprint && <span className="mt-0.5 block break-all text-[13px] tabular-nums text-sq-muted">{lic.fingerprint}</span>}
          </>
        )
      }
    >
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {lic && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {lic.over_limit && (
              <Pill tone="danger">
                понад ліміт ({lic.installs} &gt; {lic.instance_limit})
              </Pill>
            )}
            {lic.cloned && <Pill tone="warn">можливий клон — один id з кількох адрес</Pill>}
            {!lic.verified && <Pill>ключ не підтверджено</Pill>}
            {devLabel(lic) && (
              <Pill tone="info" title={DEV_HINT}>
                {devLabel(lic)}
              </Pill>
            )}
          </div>

          <section className="space-y-2">
            <h3 className="sq-section-label">Копії ({lic.instances.length})</h3>
            <div className="space-y-2">
              {lic.instances.map((inst) => (
                <div key={inst.instance_id} className="rounded-sq bg-sq-empty/60 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="break-all text-[14px] tabular-nums text-sq-text">{inst.instance_id}</span>
                    <span className="flex shrink-0 gap-1">
                      {inst.dev && (
                        <Pill tone="info" title={DEV_HINT}>
                          розробка
                        </Pill>
                      )}
                      {inst.cloned && <Pill tone="warn">клон?</Pill>}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {inst.origins.map((o) => (
                      <li key={o.url || '(none)'} className="flex flex-wrap items-baseline justify-between gap-2 text-[14px]">
                        <span className="break-all text-sq-text">{originLabel(o.url, o.ip)}</span>
                        <span className="whitespace-nowrap text-[13px] text-sq-muted">
                          {originNote(o.url, o.ip) && `${originNote(o.url, o.ip)} · `}
                          {formatWhen(o.last_seen)} · {o.seen_count}×
                        </span>
                      </li>
                    ))}
                  </ul>
                  {/* Only a copy whose key did not verify counts launches and can be warned. */}
                  {notice && !inst.verified && (
                    <CopyNoticeEditor
                      instanceId={inst.instance_id}
                      launches={inst.client_launches}
                      notice={inst.notice}
                      settings={notice}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2 border-t border-sq-divider pt-4">
            {confirming ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] text-sq-text">
                  Прибрати {lic.total_pings} пінгів цієї ліцензії? Копія, що працює, з'явиться знову з наступним пінгом.
                </span>
                <Button variant="danger" disabled={deleting} onClick={() => void remove()}>
                  {deleting ? 'Видаляю…' : 'Так, видалити'}
                </Button>
                <Button disabled={deleting} onClick={() => setConfirming(false)}>
                  Ні
                </Button>
              </div>
            ) : (
              <Button variant="dangerLink" onClick={() => setConfirming(true)}>
                Видалити записи
              </Button>
            )}
            <p className="text-[13px] text-sq-muted">
              Для рядка «Без ключа», що лишився від копії, якій ключ задали пізніше, або від запусків «розробка». Це
              лише історія пінгів — нічого не вимикає.
            </p>
          </section>
        </>
      )}
    </Drawer>
  );
}
