// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const meta = new Map<string, unknown>();
vi.mock('@pos/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pos/platform')>()),
  getMeta: async (key: string) => meta.get(key),
  setMeta: async (key: string, value: unknown) => void meta.set(key, value),
}));

import UkrsibTerminalCard from './UkrsibTerminalCard';
import { UKRSIB_BANK } from '../lib/ukrsib';

const KEY = UKRSIB_BANK.metaKey;

describe('UkrsibTerminalCard', () => {
  beforeEach(() => {
    meta.clear();
    invoke.mockReset();
  });

  it('saves the terminal on this computer only with a local address', async () => {
    render(<UkrsibTerminalCard className="" />);
    fireEvent.click(screen.getByTestId('ukrsib-terminal-enabled'));
    fireEvent.change(screen.getByTestId('ukrsib-terminal-host'), { target: { value: '8.8.8.8' } });
    expect(screen.getByTestId('ukrsib-terminal-host-problem')).toHaveTextContent('локальній мережі');
    expect(screen.getByTestId('ukrsib-terminal-save')).toBeDisabled();

    fireEvent.change(screen.getByTestId('ukrsib-terminal-host'), { target: { value: '192.168.1.50' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ukrsib-terminal-save'));
    });
    expect(meta.get(KEY)).toEqual({ enabled: true, host: '192.168.1.50', port: 2000 });
    expect(screen.getByTestId('ukrsib-terminal-status')).toHaveTextContent('оплата карткою піде на термінал');
  });

  it('checks the link and names the terminal', async () => {
    meta.set(KEY, { enabled: true, host: '192.168.1.50', port: 2000 });
    invoke.mockResolvedValueOnce({
      sent: true,
      response: { RESP: 'ACQ', RC: '0', TID: '12123123' },
      confirmation: null,
      error: null,
    });
    render(<UkrsibTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('ukrsib-terminal-host')).toHaveValue('192.168.1.50'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ukrsib-terminal-check'));
    });
    expect(invoke).toHaveBeenCalledWith('bpos_terminal', {
      host: '192.168.1.50',
      port: 2000,
      op: { op: 'acquirers' },
    });
    expect(screen.getByTestId('ukrsib-terminal-status')).toHaveTextContent('Термінал на зв’язку · TID 12123123');
  });

  it('says when the terminal does not answer', async () => {
    meta.set(KEY, { enabled: true, host: '192.168.1.50', port: 2000 });
    invoke.mockResolvedValueOnce({ sent: false, response: null, confirmation: null, error: 'Термінал не відповідає за адресою' });
    render(<UkrsibTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('ukrsib-terminal-host')).toHaveValue('192.168.1.50'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ukrsib-terminal-check'));
    });
    expect(screen.getByTestId('ukrsib-terminal-status')).toHaveTextContent('Немає зв’язку: Термінал не відповідає');
  });
});
