// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The owner's product list drew a 40 px box from the ORIGINAL photo of every
// card at once, which is what made «Товари» slow to open. These pin the cure:
// the thumbnail first, nothing asked for until the row is near the screen, and
// a card whose thumbnail does not exist still gets its picture.

import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RowThumb } from './RowThumb';

const PHOTO = '/pos-uploads/0a1b2c3d-1111-2222-3333-444455556666.jpg';
const THUMB = '/pos-uploads/0a1b2c3d-1111-2222-3333-444455556666.t.webp';

function img(container: HTMLElement): HTMLImageElement | null {
  return container.querySelector('img');
}

describe('RowThumb', () => {
  it('asks for the thumbnail, not the photo', () => {
    const { container } = render(<RowThumb imageUrl={PHOTO} />);
    expect(img(container)!.getAttribute('src')).toContain(THUMB);
    expect(img(container)!.getAttribute('src')).not.toContain('.jpg');
  });

  it('waits until the row is near the screen and never blocks on unpacking', () => {
    // The list mounts the whole catalogue; without these every row of it asks
    // for its picture the moment the page opens.
    const { container } = render(<RowThumb imageUrl={PHOTO} />);
    expect(img(container)!.getAttribute('loading')).toBe('lazy');
    expect(img(container)!.getAttribute('decoding')).toBe('async');
    expect(img(container)!.getAttribute('width')).toBe('40');
    expect(img(container)!.getAttribute('height')).toBe('40');
  });

  it('falls back to the photo when no thumbnail was made', () => {
    // An upload the backfill has not reached: a missing thumbnail must cost the
    // row one failed request, not its picture.
    const { container } = render(<RowThumb imageUrl={PHOTO} />);
    fireEvent.error(img(container)!);
    expect(img(container)!.getAttribute('src')).toContain(PHOTO);
  });

  it('shows the placeholder once the photo fails too', () => {
    const { container } = render(<RowThumb imageUrl={PHOTO} />);
    fireEvent.error(img(container)!);
    fireEvent.error(img(container)!);
    expect(img(container)).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('draws a demo picture as it is — an SVG has no thumbnail', () => {
    const { container } = render(<RowThumb imageUrl="/demo-clothing/tshirt.svg" />);
    expect(img(container)!.getAttribute('src')).toContain('/demo-clothing/tshirt.svg');
  });

  it('shows the placeholder for a card with no photo', () => {
    const { container } = render(<RowThumb imageUrl={null} />);
    expect(img(container)).toBeNull();
  });

  it('starts over when the card gets a new photo', () => {
    const { container, rerender } = render(<RowThumb imageUrl={PHOTO} />);
    fireEvent.error(img(container)!);
    fireEvent.error(img(container)!);
    rerender(<RowThumb imageUrl="/pos-uploads/ffffffff-1111-2222-3333-444455556666.png" />);
    expect(img(container)!.getAttribute('src')).toContain('ffffffff-1111-2222-3333-444455556666.t.webp');
  });
});
