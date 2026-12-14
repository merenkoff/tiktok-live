// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { invoke } from '@tauri-apps/api/core';

export interface UpdateInfo {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  download_url: string | null;
  release_url: string | null;
  notes: string | null;
  /** macOS, the Linux AppImage, the Linux `.deb` and the Windows `setup.exe` update in place; the rest download by hand. */
  can_self_update: boolean;
  /**
   * The press opens the system's administrator-password dialog (a Linux `.deb`,
   * installed by `dpkg` as root). Absent from a desktop released up to 2.11.0.
   */
  asks_admin_password?: boolean;
  /**
   * The Microsoft Store build: the Store installs its updates and the till does
   * not know whether a newer version exists. Absent from every other build.
   */
  store_managed?: boolean;
}

export function checkForUpdate(): Promise<UpdateInfo> {
  return invoke('check_for_update');
}

/**
 * Downloads, verifies and installs the update, then restarts the app — so this
 * promise only ever settles by rejecting. Offer it when `can_self_update`.
 *
 * `updateToken` is this deployment's delivery token for the author's update feed
 * (`fetchUpdateToken` in `./updateToken`; TechDocs/POS_LICENSING.md 2D-B). The
 * command sends it only to the update endpoint baked into the binary and drops it
 * before the installer is downloaded. This file stays free of `@pos/platform`
 * on purpose: the update store reaches it from the global test setup and from
 * every screen's chrome, and the whole platform barrel does not belong there.
 */
export function installUpdate(updateToken: string | null = null): Promise<void> {
  return invoke('install_update', { updateToken });
}
