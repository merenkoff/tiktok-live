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

import PrivatTerminalCard from './PrivatTerminalCard';
import { PRIVAT_TERMINAL_META_KEY } from '../lib/privatTerminal';

describe('PrivatTerminalCard', () => {
  beforeEach(() => {
    meta.clear();
    invoke.mockReset();
  });

  it('saves the terminal on this computer only with a local address', async () => {
    render(<PrivatTerminalCard className="" />);
    fireEvent.click(screen.getByTestId('privat-terminal-enabled'));
    fireEvent.change(screen.getByTestId('privat-terminal-host'), { target: { value: '8.8.8.8' } });
    expect(screen.getByTestId('privat-terminal-host-problem')).toHaveTextContent('локальній мережі');
    expect(screen.getByTestId('privat-terminal-save')).toBeDisabled();

    fireEvent.change(screen.getByTestId('privat-terminal-host'), { target: { value: '192.168.1.50' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('privat-terminal-save'));
    });
    expect(meta.get(PRIVAT_TERMINAL_META_KEY)).toEqual({ enabled: true, host: '192.168.1.50', port: 2000 });
    expect(screen.getByTestId('privat-terminal-status')).toHaveTextContent('оплата карткою піде на термінал');
  });

  it('checks the link and names the terminal', async () => {
    meta.set(PRIVAT_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.50', port: 2000 });
    invoke.mockResolvedValueOnce({
      sent: true,
      response: { method: 'ServiceMessage', params: { msgType: 'identify', vendor: 'PAX', model: 'A920' } },
      error: null,
    });
    render(<PrivatTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('privat-terminal-host')).toHaveValue('192.168.1.50'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('privat-terminal-check'));
    });
    expect(invoke).toHaveBeenCalledWith('privat_terminal', {
      host: '192.168.1.50',
      port: 2000,
      op: { op: 'identify' },
    });
    expect(screen.getByTestId('privat-terminal-status')).toHaveTextContent('Термінал на зв’язку · PAX A920');
  });

  it('says when the terminal does not answer', async () => {
    meta.set(PRIVAT_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.50', port: 2000 });
    invoke.mockResolvedValueOnce({ sent: false, response: null, error: 'Термінал не відповідає за адресою' });
    render(<PrivatTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('privat-terminal-host')).toHaveValue('192.168.1.50'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('privat-terminal-check'));
    });
    expect(screen.getByTestId('privat-terminal-status')).toHaveTextContent('Немає зв’язку: Термінал не відповідає');
  });
});
