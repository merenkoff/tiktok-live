// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { parseVersionFromUrl } from '../../lib/moduleRemoteForm';
import { ProbeNote } from '../ProbeNote';
import type { ProbeState } from '../probe';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Pill } from '../ui/Pill';

/**
 * One module source of a store: where its code comes from, with the check of
 * the signed manifest beside the address. `plain` is the same row inside a
 * catalog card, which already says the module's name and version.
 */
export function SourceRow({
  id,
  title,
  note,
  url,
  probe,
  onUrl,
  onProbe,
  onEdit,
  onRemove,
  removeLabel,
  plain = false,
  locked = null,
}: {
  id: string;
  title: string;
  note: string;
  url: string;
  probe: ProbeState | undefined;
  onUrl: (url: string) => void;
  onProbe: () => void;
  onEdit?: () => void;
  onRemove: () => void;
  removeLabel: string;
  plain?: boolean;
  /**
   * Why the address may not change — the module is pinned (СА3-Б). The field
   * is read-only and «Змінити» is gone; disconnecting stays (the pin leaves
   * with the module). The server refuses a changed address of a pinned module too.
   */
  locked?: string | null;
}) {
  const version = parseVersionFromUrl(url);
  return (
    <div
      className={plain ? 'space-y-2' : 'space-y-2 rounded-card bg-white px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]'}
      data-testid={`source-${id}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {!plain && <span className="text-[15px] font-semibold text-sq-text">{title}</span>}
        <span className="font-mono text-[12px] text-sq-muted">{note}</span>
        {!plain && version && <Pill tone="info">версія {version}</Pill>}
        <span className="ml-auto flex items-center gap-4">
          {onEdit && !locked && (
            <Button variant="link" size="sm" onClick={onEdit}>
              Змінити
            </Button>
          )}
          <Button variant="dangerLink" size="sm" onClick={onRemove}>
            {removeLabel}
          </Button>
        </span>
      </div>
      <div className="flex gap-2">
        <input
          aria-label={`Джерело ${id}`}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          readOnly={Boolean(locked)}
          spellCheck={false}
          className={`${INPUT} min-w-0 flex-1 font-mono text-[13px]`}
        />
        <Button onClick={onProbe}>Перевірити</Button>
      </div>
      {locked && <p className="text-[13px] text-sq-muted">{locked}</p>}
      {probe && <ProbeNote probe={probe} />}
    </div>
  );
}
