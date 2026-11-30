// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The guard at the document: which clicks it holds and what it hands the page.
// The page-level behaviour (the question, «Піти») is `ProductPage.leave.test`.

import { render, screen } from '@testing-library/react';
import { useEffect } from 'react';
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

// A dialog with its own unsaved edits over an unsaved card: the inner one is
// asked, and passes the route on to the outer one once its owner agrees.
function Nested({
  outer,
  inner,
  onOuter,
  onInner,
  expose,
}: {
  outer: boolean;
  inner: boolean;
  onOuter: (href: string) => void;
  onInner: (href: string) => void;
  expose: (passOn: (href: string) => boolean) => void;
}) {
  useLeaveGuard(outer, onOuter);
  return (
    <>
      <a href="/admin/products/9" onClick={(e) => e.preventDefault()}>link</a>
      {/* Becomes dirty after the card did, as a dialog opened over it does. */}
      <Inner dirty={inner} onAttempt={onInner} expose={expose} />
    </>
  );
}

function Inner({
  dirty,
  onAttempt,
  expose,
}: {
  dirty: boolean;
  onAttempt: (href: string) => void;
  expose: (passOn: (href: string) => boolean) => void;
}) {
  const passOn = useLeaveGuard(dirty, onAttempt);
  useEffect(() => {
    expose(passOn);
  }, [expose, passOn]);
  return null;
}

describe('useLeaveGuard — nested', () => {
  it('asks only the innermost guard, which passes the route on to the one outside it', async () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    let passOn: (href: string) => boolean = () => false;
    const { rerender } = render(
      <Nested outer inner={false} onOuter={onOuter} onInner={onInner} expose={(p) => (passOn = p)} />
    );
    rerender(<Nested outer inner onOuter={onOuter} onInner={onInner} expose={(p) => (passOn = p)} />);

    await userEvent.click(screen.getByText('link'));
    expect(onInner).toHaveBeenCalledWith('/admin/products/9');
    expect(onOuter).not.toHaveBeenCalled();

    expect(passOn('/admin/products/9')).toBe(true);
    expect(onOuter).toHaveBeenCalledWith('/admin/products/9');
  });

  it('says there is no one to pass to when the outside holds nothing', async () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    let passOn: (href: string) => boolean = () => true;
    render(<Nested outer={false} inner onOuter={onOuter} onInner={onInner} expose={(p) => (passOn = p)} />);

    await userEvent.click(screen.getByText('link'));
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(passOn('/admin/products/9')).toBe(false);
    expect(onOuter).not.toHaveBeenCalled();
  });

  it('lets the outer guard answer once the inner one has nothing unsaved', async () => {
    const onOuter = vi.fn();
    const onInner = vi.fn();
    render(<Nested outer inner={false} onOuter={onOuter} onInner={onInner} expose={() => {}} />);

    await userEvent.click(screen.getByText('link'));
    expect(onOuter).toHaveBeenCalledWith('/admin/products/9');
    expect(onInner).not.toHaveBeenCalled();
  });
});
