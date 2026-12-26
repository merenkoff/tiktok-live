// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { posRequest, refusalBody, serverMessage, statusOf } from './hostPlatform';
import { changesOf, issuesFor, merge, type Content, type Snapshot } from './storefront';

const path = '/online-store/storefront';
const read = () => posRequest<Snapshot>('get', path);

export function useStorefrontContent(supported: boolean) {
  const [saved, setSaved] = useState<Snapshot>();
  const [draft, setDraft] = useState<Content>({});
  const [attempt, retry] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState('');
  const [conflict, setConflict] = useState<Snapshot>();
  const [uncertain, setUncertain] = useState(false);

  function accept(snapshot: Snapshot) {
    setSaved(snapshot);
    setDraft(snapshot.storefront);
    setConflict(undefined);
    setError('');
    setInvalid('');
    setUncertain(false);
  }

  useEffect(() => {
    if (!supported) return;
    let active = true;
    setLoadError('');
    read()
      .then((view) => {
        if (active) accept(view);
      })
      .catch((e) => {
        if (active) setLoadError(serverMessage(e, 'Не вдалося прочитати вміст вітрини.'));
      });
    return () => {
      active = false;
    };
  }, [supported, attempt]);

  const changes = changesOf(saved?.storefront ?? {}, draft);
  const issues = issuesFor(draft);
  const dirty = !!saved && (!!Object.keys(changes).length || !!Object.keys(issues).length);

  function edit(part: Partial<Content>) {
    setDraft({ ...draft, ...part });
    setInvalid('');
    setError('');
  }

  function resolve(keepMine: boolean) {
    if (!conflict) return;
    accept(conflict);
    if (keepMine) setDraft(merge(conflict.storefront, changes));
  }

  // Never retry a write against a newer version without an explicit decision.
  async function verify(): Promise<boolean> {
    try {
      const current = await read();
      setUncertain(false);
      if (!Object.keys(changesOf(current.storefront, merge(current.storefront, changes))).length) {
        accept(current);
        return true;
      }
      if (current.version !== saved?.version) setConflict(current);
      setError('Відповідь втрачено. Звірте вміст вітрини перед повторним збереженням.');
    } catch {
      setUncertain(true);
      setError('Не вдалося перевірити запис. Натисніть «Зберегти» для повторної перевірки.');
    }
    return false;
  }

  async function save(): Promise<boolean> {
    if (!saved || !dirty) return true;
    if (conflict) return false;
    if (uncertain) return verify();
    const first = Object.keys(issues)[0];
    if (first) {
      setInvalid(first);
      setError('Вміст вітрини. ' + issues[first]);
      return false;
    }
    try {
      accept(await posRequest<Snapshot>('patch', path, { version: saved.version, changes }));
      return true;
    } catch (e) {
      const status = statusOf(e);
      const body = refusalBody(e);
      if (status === null || status >= 500) return verify();
      if (status === 409 && body?.code === 'storefront_changed' && body.current) {
        setConflict(body.current as Snapshot);
        setError('Вітрину змінено в іншій вкладці. Порівняйте версії.');
      } else {
        if (typeof body?.field === 'string') setInvalid(body.field);
        setError(serverMessage(e, 'Не вдалося зберегти вміст вітрини.'));
      }
      return false;
    }
  }

  return {
    draft,
    saved,
    dirty,
    changes,
    edit,
    save,
    conflict,
    resolve,
    uncertain,
    error,
    issues: invalid && !issues[invalid] ? { ...issues, [invalid]: error } : issues,
    invalid,
    loadError,
    reload: () => retry(attempt + 1),
  };
}
