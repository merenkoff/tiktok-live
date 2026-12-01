// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The orders under `/online-orders/*` (till) and `/admin/online-orders/*`
// (owner's cabinet): the list, «Зарезервовано», one order.

import { Route, Routes } from 'react-router-dom';
import type { OrdersFrame } from '../components/Frame';
import { OrdersPage } from './OrdersPage';
import { OrderPage } from './OrderPage';
import { ReservedPage } from './ReservedPage';

export function OrdersRoutes({ frame = 'till' }: { frame?: OrdersFrame }): JSX.Element {
  return (
    <Routes>
      <Route index element={<OrdersPage frame={frame} />} />
      <Route path="reserved" element={<ReservedPage frame={frame} />} />
      <Route path=":orderId" element={<OrderPage frame={frame} />} />
    </Routes>
  );
}
