// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const meta = new Map<string, unknown>();
let failSave = false;
vi.mock('@pos/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pos/platform')>()),
  getMeta: async (key: string) => meta.get(key),
  setMeta: async (key: string, value: unknown) => {
    if (failSave) throw new Error('quota');
    meta.set(key, value);
  },
}));

import SsiTerminalCard from './SsiTerminalCard';
import { SSI_TERMINAL_META_KEY } from '../lib/ssiTerminal';

describe('SsiTerminalCard', () => {
  beforeEach(() => {
    meta.clear();
    failSave = false;
    invoke.mockReset();
  });

  it('says so when the settings could not be kept', async () => {
    failSave = true;
    render(<SsiTerminalCard className="" />);
    fireEvent.click(screen.getByTestId('ssi-terminal-enabled'));
    fireEvent.change(screen.getByTestId('ssi-terminal-host'), { target: { value: '192.168.1.60' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ssi-terminal-save'));
    });
    expect(meta.has(SSI_TERMINAL_META_KEY)).toBe(false);
    expect(screen.getByTestId('ssi-terminal-status')).toHaveTextContent('Не вдалося зберегти');
  });

  it('saves the terminal on this computer only with a local address and a clean merchant id', async () => {
    render(<SsiTerminalCard className="" />);
    fireEvent.click(screen.getByTestId('ssi-terminal-enabled'));
    fireEvent.change(screen.getByTestId('ssi-terminal-host'), { target: { value: '8.8.8.8' } });
    expect(screen.getByTestId('ssi-terminal-host-problem')).toHaveTextContent('локальній мережі');
    expect(screen.getByTestId('ssi-terminal-save')).toBeDisabled();

    fireEvent.change(screen.getByTestId('ssi-terminal-host'), { target: { value: '192.168.1.60' } });
    fireEvent.change(screen.getByTestId('ssi-terminal-merchant'), { target: { value: 'M-1' } });
    expect(screen.getByTestId('ssi-terminal-merchant-problem')).toHaveTextContent('латинські літери й цифри');
    expect(screen.getByTestId('ssi-terminal-save')).toBeDisabled();

    fireEvent.change(screen.getByTestId('ssi-terminal-merchant'), { target: { value: '000000060007176' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ssi-terminal-save'));
    });
    expect(meta.get(SSI_TERMINAL_META_KEY)).toEqual({
      enabled: true,
      host: '192.168.1.60',
      port: 3000,
      merchantId: '000000060007176',
    });
    expect(screen.getByTestId('ssi-terminal-status')).toHaveTextContent('оплата карткою піде на термінал');
  });

  it('checks the link and names the terminal', async () => {
    meta.set(SSI_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.60', port: 3000, merchantId: '' });
    invoke.mockResolvedValueOnce({
      sent: true,
      response: { method: 'GetTerminalInfo', error: false, params: { model: 'X990' } },
      error: null,
      uid: null,
    });
    render(<SsiTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('ssi-terminal-host')).toHaveValue('192.168.1.60'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ssi-terminal-check'));
    });
    expect(invoke).toHaveBeenCalledWith('ssi_terminal', { host: '192.168.1.60', port: 3000, op: { op: 'info' } });
    expect(screen.getByTestId('ssi-terminal-status')).toHaveTextContent('Термінал на зв’язку · X990');
  });

  it('says when the terminal does not answer', async () => {
    meta.set(SSI_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.60', port: 3000, merchantId: '' });
    invoke.mockResolvedValueOnce({ sent: false, response: null, error: 'Термінал не відповідає за адресою', uid: null });
    render(<SsiTerminalCard className="" />);
    await waitFor(() => expect(screen.getByTestId('ssi-terminal-host')).toHaveValue('192.168.1.60'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ssi-terminal-check'));
    });
    expect(screen.getByTestId('ssi-terminal-status')).toHaveTextContent('Немає зв’язку: Термінал не відповідає');
  });
});
