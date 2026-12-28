// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Entry point for the standalone `online-pay` remote, built by
// `pos/vite.online-pay-remote.config.ts` with react + react-router + zustand +
// `@pos/platform` left external so the host provides the singletons.
import '@host/modules/remote-styles.css';
import { POS_APP_VERSION } from '@host/platform/version';
import { onlinePayModule } from './manifest';

export const manifest = { ...onlinePayModule, version: POS_APP_VERSION };
