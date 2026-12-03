// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/api/websocket.ts

import websocket, { WebSocket } from '@fastify/websocket';
import { RawData } from 'ws';
import { FastifyInstance, FastifyRequest } from 'fastify';

import { sessionManager } from '../sessions/sessions.manager.js';
import { verifyToken } from '../core/auth.js';
import { logger } from '../logger.js';
import { liveDeskEvents, liveStoreIdsOfUser, type LiveDeskEvent } from '../pos/live-desk.service.js';

type LogsStreamQuery = {
  Querystring: {
    token?: string;
  };
};

export async function setupWebSocket(
  fastify: FastifyInstance
): Promise<void> {

  // Register WebSocket plugin
  await fastify.register(websocket);

  fastify.get<LogsStreamQuery>(
    '/api/sessions/logs/stream',
    { websocket: true },

    async (
      socket: WebSocket,
      request: FastifyRequest<LogsStreamQuery>
    ) => {

      try {
        // Auth via query params
        const token = request.query.token;

        if (!token) {
          socket.close();
          return;
        }

        // Verify token
        const auth = verifyToken(token);

        if (!auth) {
          socket.close();
          return;
        }

        const userId = auth.userId;

        logger.info(`WebSocket connected for user ${userId}`);

        // Send initial logs
        const initialLogs = sessionManager.getLogs(userId, 100);

        socket.send(JSON.stringify({
          type: 'initial',
          logs: initialLogs,
          timestamp: new Date().toISOString(),
        }));

        // Send welcome message
        socket.send(JSON.stringify({
          type: 'connected',
          message: 'Connected to live logs',
          timestamp: new Date().toISOString(),
        }));

        // Listen for new logs
        const onLogAdded = (event: any) => {
          if (event.user_id === userId) {
            try {

              socket.send(JSON.stringify({
                type: 'log',
                log: event.log,
                timestamp: new Date().toISOString(),
              }));

            } catch (error) {

              logger.error('Error sending log via WebSocket', {
                error,
              });

            }
          }
        };

        sessionManager.on('logAdded', onLogAdded);

        // Session started
        const onSessionStarted = (event: any) => {
          if (event.user_id === userId) {

            socket.send(JSON.stringify({
              type: 'sessionStarted',
              sessionId: event.sessionId,
              username: event.username,
              timestamp: new Date().toISOString(),
            }));

          }
        };

        // Session stopped
        const onSessionStopped = (event: any) => {
          if (event.user_id === userId) {

            socket.send(JSON.stringify({
              type: 'sessionStopped',
              sessionId: event.sessionId,
              timestamp: new Date().toISOString(),
            }));

          }
        };

        sessionManager.on('sessionStarted', onSessionStarted);
        sessionManager.on('sessionStopped', onSessionStopped);

        // The broadcast desk's claims (track ЕФ, ЕФ2) for the stores this
        // LIVE account sells as — read once per connection, without awaiting
        // here: the close handler below must be registered before any await,
        // or a socket that closes meanwhile leaks every listener above.
        const deskStores = new Set<number>();
        void liveStoreIdsOfUser(userId).then((ids) => {
          for (const id of ids) deskStores.add(id);
        });
        const onDeskChange = (event: LiveDeskEvent) => {
          if (!deskStores.has(event.storeId) || socket.readyState !== socket.OPEN) return;
          try {
            socket.send(JSON.stringify(
              event.kind === 'claim'
                ? { type: 'liveClaim', storeId: event.storeId, claim: event.claim, timestamp: new Date().toISOString() }
                : { type: 'liveBroadcast', storeId: event.storeId, broadcast: event.broadcast, timestamp: new Date().toISOString() }
            ));
          } catch (error) {
            logger.error('Error sending a desk change via WebSocket', { error });
          }
        };
        liveDeskEvents.on('change', onDeskChange);

        // Incoming messages
        socket.on('message', (data: RawData)=> {

          try {

            const message = JSON.parse(data.toString());

            logger.debug(
              `WebSocket message from user ${userId}:`,
              message
            );

            if (message.type === 'ping') {

              socket.send(JSON.stringify({
                type: 'pong',
              }));

            }

          } catch (error) {

            logger.error(
              'Error handling WebSocket message',
              { error }
            );

          }
        });

        // Disconnect
        socket.on('close', () => {

          sessionManager.off('logAdded', onLogAdded);
          sessionManager.off('sessionStarted', onSessionStarted);
          sessionManager.off('sessionStopped', onSessionStopped);
          liveDeskEvents.off('change', onDeskChange);

          logger.info(
            `WebSocket disconnected for user ${userId}`
          );
        });

        // Error
        socket.on('error', (error) => {

          logger.error('WebSocket error', {
            error,
            userId,
          });

        });

      } catch (error) {

        logger.error('WebSocket setup error', {
          error,
        });

        socket.close();
      }
    }
  );
}