// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ReactNode } from 'react';

/**
 * A field with its name above it — never a placeholder standing in for a
 * label. The hint turns red when it is the error.
 */
export function Field({
  label,
  hint,
  invalid,
  className = '',
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  invalid?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[13px] font-semibold text-sq-secondary">{label}</span>
      {children}
      {hint && (
        <span className={`mt-1 block text-[13px] leading-snug ${invalid ? 'text-sq-danger' : 'text-sq-muted'}`}>{hint}</span>
      )}
    </label>
  );
}
