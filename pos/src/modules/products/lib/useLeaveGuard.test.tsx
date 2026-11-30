// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The guard at the document: which clicks it holds and what it hands the page.
// The page-level behaviour (the question, «Піти») is `ProductPage.leave.test`.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useLeaveGuard } from './useLeaveGuard';

function Page({ dirty, onAttempt }: { dirty: boolean; onAttempt: (href: string) => void }) {
  useLeaveGuard(dirty, onAttempt);
  // A click the guard lets through must not make jsdom navigate.
  const stay = (e: { preventDefault: () => void }) => e.preventDefault();
  return (
    <>
      <a href="/admin/products/7?tab=x" onClick={stay}>web</a>
      <a href="#/admin/products/7" onClick={stay}>desktop</a>
      <a href="#recipe" onClick={stay}>anchor</a>
      <a href="/admin/products/7" target="_blank" rel="noreferrer" onClick={stay}>new tab</a>
    </>
  );
}

describe('useLeaveGuard', () => {
  it('lets every link through while nothing is unsaved', async () => {
    const onAttempt = vi.fn();
    render(<Page dirty={false} onAttempt={onAttempt} />);
    await userEvent.click(screen.getByText('web'));
    await userEvent.click(screen.getByText('desktop'));
    expect(onAttempt).not.toHaveBeenCalled();
  });

  it('holds an in-app link and hands over its route', async () => {
    const onAttempt = vi.fn();
    render(<Page dirty onAttempt={onAttempt} />);
    await userEvent.click(screen.getByText('web'));
    expect(onAttempt).toHaveBeenCalledWith('/admin/products/7?tab=x');
  });

  it('holds the desktop till’s hash-router link as the route inside the hash', async () => {
    const onAttempt = vi.fn();
    render(<Page dirty onAttempt={onAttempt} />);
    await userEvent.click(screen.getByText('desktop'));
    expect(onAttempt).toHaveBeenCalledWith('/admin/products/7');
  });

  it('leaves a page’s own anchor and a new tab alone', async () => {
    const onAttempt = vi.fn();
    render(<Page dirty onAttempt={onAttempt} />);
    await userEvent.click(screen.getByText('anchor'));
    await userEvent.click(screen.getByText('new tab'));
    expect(onAttempt).not.toHaveBeenCalled();
  });
});
