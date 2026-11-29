// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ReactNode } from 'react';

/**
 * The super admin's table: a white card that scrolls sideways on a narrow
 * screen instead of squeezing its columns, quiet headings that stay put while
 * the rows scroll under them, hairline rows.
 */
export function TableFrame({ minWidth, children }: { minWidth: number; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-card bg-white shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
      <table className="w-full border-collapse text-[15px]" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

export function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return (
    <th
      scope="col"
      className={`sticky top-0 z-[1] bg-white px-3.5 py-2.5 text-[13px] font-semibold text-sq-muted whitespace-nowrap shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] ${
        right ? 'text-right' : 'text-left'
      }`}
    >
      {children}
    </th>
  );
}

/** One line across the table: «Завантаження…», «нічого немає». */
export function NoteRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3.5 py-8 text-center text-[15px] text-sq-muted">
        {children}
      </td>
    </tr>
  );
}
