// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Entry point for the standalone `ssi-terminal` remote, built by
// `pos/vite.ssi-terminal-remote.config.ts` with react + zustand +
// `@pos/platform` left external so the host provides the singletons.
//
// `version` is stamped from THIS build's `POS_APP_VERSION` (deep import, so it
// is bundled locally) and shows up in the host's `session_manifest` telemetry.
import '@host/modules/remote-styles.css';
import { POS_APP_VERSION } from '@host/platform/version';
import { ssiTerminalModule } from './manifest';

export const manifest = { ...ssiTerminalModule, version: POS_APP_VERSION };
