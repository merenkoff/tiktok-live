// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

export {
  enableOfflinePos,
  enableOfflineReads,
  isOfflinePosEnabled,
  isOfflineReadsEnabled,
  offlineMode,
} from './enabled';
export { startOfflineRuntime, runSync } from './sync';
export { cashierApi } from './cashierApi';
export { useOfflineStatus } from './status';
export {
  availableCodes,
  clearLease,
  leaseSummary,
  refreshLease,
  refusalText,
  type StampRefusal,
} from './lease';
export {
  OfflineAuthError,
  OfflineRefundError,
  OfflineWriteError,
  OfflineFiscalError,
  FiscalSaleUnknownError,
} from './errors';
export {
  saveStaffUnlock,
  updateStaffUnlockStoreFlags,
  localPinLogin,
  localOwnerLogin,
  hasUnlockForAuth,
} from './auth-local';
export { refreshSnapshot } from './repository';
export { cacheQrImage } from './photos';
export { adoptStore, offlineRefusal, switchRefusal, tillStore, type TillStore } from './tillStore';
