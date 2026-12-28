// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Контакти й логотип» as state: the profile as saved, the draft the owner
// edits, the logo upload, and the save of only what changed. The section draws
// it; the «Інтернет-магазин» page owns the ONE «Зберегти» that saves it
// together with the shop's settings, so an owner never presses one button and
// leaves the other half unsaved.

import { useEffect, useState } from 'react';
import { contactsPatch, draftOf, logoProblem, type ContactField, type ContactsDraft, type StoreProfileView } from './contacts';
import { serverMessage, statusOf } from './hostPlatform';
import { getProfile, saveProfile, uploadLogo } from './profileApi';

export type ContactsState = 'loading' | 'ready' | 'unavailable' | 'error';

export interface Contacts {
  state: ContactsState;
  draft: ContactsDraft | null;
  /** Last profile confirmed by the server, even if the latest write failed. */
  savedTiktok: string;
  /** What a save would send; null — nothing changed. */
  patch: Record<string, string | null> | null;
  uploading: boolean;
  /** Why the picked file is not the logo (or its upload failed); shown beside the logo. */
  logoError: string | null;
  /** The server's refusal of the last save, in its own words; cleared by the next edit. */
  saveError: string | null;
  setField(key: ContactField, value: string): void;
  pickLogo(file: File | undefined): void;
  removeLogo(): void;
  /**
   * Sends the patch and takes the profile the server answers. True when saved
   * (or nothing to save), false with `saveError` set. The page keeps every
   * field disabled meanwhile, so the answer replaces nothing the owner typed.
   */
  save(): Promise<boolean>;
}

export function useContacts(): Contacts {
  const [state, setState] = useState<ContactsState>('loading');
  const [saved, setSaved] = useState<StoreProfileView | null>(null);
  const [draft, setDraft] = useState<ContactsDraft | null>(null);
  const [uploading, setUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    getProfile()
      .then((view) => {
        if (!view.available) {
          setState('unavailable');
          return;
        }
        setSaved(view);
        setDraft(draftOf(view));
        setState('ready');
      })
      .catch((e) => {
        // A server older than the profile for online stores answers 404 / 409.
        const status = statusOf(e);
        setState(status === 404 || status === 409 ? 'unavailable' : 'error');
      });
  }, []);

  const patch = saved && draft ? contactsPatch(saved, draft) : null;

  function setField(key: ContactField, value: string) {
    setDraft((current) => (current ? { ...current, fields: { ...current.fields, [key]: value } } : current));
    // The refusal was about what the field held; once it changes, the red line would be about nothing.
    setSaveError(null);
  }

  function pickLogo(file: File | undefined) {
    if (!file) return;
    const problem = logoProblem(file);
    setLogoError(problem);
    setSaveError(null);
    if (problem) return;
    setUploading(true);
    uploadLogo(file)
      .then(({ url }) => {
        // Only stored so far: it becomes the logo when the page is saved.
        setDraft((current) => (current ? { ...current, logo_url: url } : current));
      })
      .catch((e) => setLogoError(serverMessage(e, 'Не вдалося завантажити логотип.')))
      .finally(() => setUploading(false));
  }

  function removeLogo() {
    setDraft((current) => (current ? { ...current, logo_url: null } : current));
    setLogoError(null);
    setSaveError(null);
  }

  async function save(): Promise<boolean> {
    if (!patch) return true;
    setSaveError(null);
    try {
      const view = await saveProfile(patch);
      setSaved(view);
      setDraft(draftOf(view));
      return true;
    } catch (e) {
      setSaveError(serverMessage(e, 'Не вдалося зберегти контакти.'));
      return false;
    }
  }

  return { state, draft, savedTiktok: saved?.tiktok ?? '', patch, uploading, logoError, saveError, setField, pickLogo, removeLogo, save };
}
