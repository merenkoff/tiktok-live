// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState } from 'react';
import { api, assetUrl } from '@pos/platform';
import { downscaleImage, PRODUCT_PHOTO } from '../../../lib/downscaleImage';
import { movePhoto, PHOTO_LIMIT, type Photo } from '../lib/gallery';

type Props = {
  photos: Photo[];
  colors: string[];
  change: (update: (current: Photo[]) => Photo[]) => void;
  server?: Photo[];
  resolve: (keepMine: boolean) => void;
};

function Preview({ photo }: { photo: Photo }) {
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!photo.file || !URL.createObjectURL) return;
    const url = URL.createObjectURL(photo.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo.file]);
  return <img src={photo.url ? assetUrl(photo.url) ?? undefined : preview} alt=""
    className="w-20 h-24 object-cover rounded-sq bg-sq-sidebar shrink-0" />;
}

export function ProductGallery({ photos, colors, change, server, resolve }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [removed, setRemoved] = useState<{ photo: Photo; index: number }[]>([]);
  const [notice, setNotice] = useState('');
  const tail = useRef(Promise.resolve());
  const next = useRef(0);
  const cancelled = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  function patch(key: string, fields: Partial<Photo>) {
    change(list => list.map(p => p.key === key ? { ...p, ...fields } : p));
  }

  // Queue by selection, independent of display order. Undo gives pending
  // uploads a new identity so a discarded request cannot replace a retry.
  function enqueue(key: string, file: File) {
    const active = () => live.current && !cancelled.current.has(key);
    tail.current = tail.current.then(async () => {
      if (!active()) return;
      try {
        const small = await downscaleImage(file, PRODUCT_PHOTO);
        if (!active()) return;
        const { url } = await api.uploadProductImage(small);
        if (active()) patch(key, { url, file: undefined });
      } catch {
        if (active()) patch(key, { error: 'Не вдалося завантажити фото' });
      }
    });
  }

  const full = photos.length >= PHOTO_LIMIT;
  function add(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    const batch = files.slice(0, PHOTO_LIMIT - photos.length).map(file => ({
      key: 'local-' + next.current++, file, url: '', color: null,
    }));
    setNotice(files.length > batch.length ? `Додано лише перші ${batch.length}. Ліміт — ${PHOTO_LIMIT} фото.` : '');
    change(list => [...list, ...batch]);
    batch.forEach(p => enqueue(p.key, p.file));
  }

  function undo() {
    const { photo, index } = removed[removed.length - 1];
    const restored = { ...photo, key: 'local-' + next.current++ };
    setRemoved(removed.slice(0, -1));
    change(list => [...list.slice(0, index), restored, ...list.slice(index)]);
    if (restored.file && !restored.error) enqueue(restored.key, restored.file);
  }

  return (
    <div className="sm:col-span-2 min-w-0 space-y-3">
      <div className="font-semibold">Фото · {photos.length} / {PHOTO_LIMIT}</div>
      {server && (
        <div role="alert" className="rounded-sq bg-sq-sidebar p-3 space-y-2">
          <p>Фото змінилися. Зараз збережено {server.length}:</p>
          <div className="flex flex-wrap gap-2">
            {server.map(p => <div key={p.key}><Preview photo={p} />{p.color ?? 'Для всіх'}</div>)}
          </div>
          <button type="button" className="sq-btn-quiet" onClick={() => resolve(false)}>Взяти збережені фото</button>
          <button type="button" className="sq-btn-quiet" onClick={() => resolve(true)}>Залишити мої фото</button>
          <p>Ваша чернетка нижче. Щоб замінити збережені фото, підтвердьте вибір і натисніть «Зберегти».</p>
        </div>
      )}
      {photos.map((p, i) => {
        const orphan = p.color && !colors.includes(p.color);
        return (
          <div key={p.key} className="flex flex-wrap gap-3 border border-sq-divider rounded-sq p-3">
            <Preview photo={p} />
            <div className="flex-1 min-w-0 space-y-1">
              <p className="font-semibold">{i === 0 ? 'Обкладинка' : `Фото ${i + 1}`}</p>
              {orphan && <p role="alert">Колір змінився · {p.color}</p>}
              {(colors.length > 0 || orphan) && (
                <select aria-label={`Колір фото ${i + 1}`} className="sq-input w-full" value={p.color ?? ''}
                  onChange={e => patch(p.key, { color: e.target.value || null })}>
                  <option value="">Для всіх</option>
                  {orphan && <option disabled value={p.color!}>{p.color}</option>}
                  {colors.map(c => <option key={c}>{c}</option>)}
                </select>
              )}
              {p.error ? <div role="alert">{p.error}
                <button type="button" className="sq-btn-quiet" onClick={() => {
                  patch(p.key, { error: undefined });
                  enqueue(p.key, p.file!);
                }}>Повторити</button>
              </div> : p.file && <p>Завантажуємо…</p>}
            </div>
            <div className="w-full flex flex-wrap items-center">
              {photos.length > 1 && <>
                <button type="button" className="sq-btn-quiet" disabled={!i} aria-label={`Ліворуч · фото ${i + 1}`}
                  onClick={() => change(list => movePhoto(list, i, i - 1))}>←</button>
                <button type="button" className="sq-btn-quiet" disabled={i === photos.length - 1} aria-label={`Праворуч · фото ${i + 1}`}
                  onClick={() => change(list => movePhoto(list, i, i + 1))}>→</button>
              </>}
              {i > 0 && <button type="button" className="sq-btn-quiet"
                onClick={() => change(list => movePhoto(list, i, 0))}>Зробити обкладинкою</button>}
              <button type="button" className="sq-btn-quiet" aria-label={`Прибрати фото ${i + 1}`} onClick={() => {
                cancelled.current.add(p.key);
                setRemoved([...removed, { photo: p, index: i }]);
                setNotice('');
                change(list => list.filter(item => item.key !== p.key));
              }}>Прибрати</button>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <input hidden type="file" aria-label="Файли фото" multiple accept="image/*" ref={picker} onChange={e => add(e.target)} />
        <input hidden type="file" aria-label="Фото з камери" capture="environment" accept="image/*" ref={camera} onChange={e => add(e.target)} />
        <button type="button" className="sq-btn-quiet" disabled={full} onClick={() => picker.current?.click()}>Додати фото</button>
        <button type="button" className="sq-btn-quiet" disabled={full} onClick={() => camera.current?.click()}>Камера</button>
        {!!removed.length && <button type="button" className="sq-btn-quiet" disabled={full} onClick={undo}>Скасувати видалення</button>}
      </div>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
