'use strict';

const env = require('./config/env');
const { pool, verifyDatabaseConnection } = require('./config/db');
const { sessionStore } = require('./config/session');
const app = require('./app');

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 12000;

let server = null;

function sanitizeShutdownError(err) {
  const code = typeof err?.code === 'string' && err.code.trim() ? err.code.trim() : null;
  const name = typeof err?.name === 'string' && err.name.trim() ? err.name.trim() : 'Error';
  return code ? `${name} (${code})` : name;
}

function createShutdownHandler({
  getServer,
  sessionStore: store,
  pool: dbPool,
  timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
  exit = process.exit,
  logger = console,
} = {}) {
  let shutdownPromise = null;

  return function shutdown(signal) {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      let hadError = false;
      let forcedExit = false;

      logger.log(`[Server] Received ${signal}. Shutting down gracefully...`);

      const failsafeTimer = setTimeout(() => {
        forcedExit = true;
        logger.error(`[Shutdown] Graceful shutdown exceeded ${timeoutMs}ms; forcing exit.`);
        exit(1);
      }, timeoutMs);
      if (typeof failsafeTimer.unref === 'function') {
        failsafeTimer.unref();
      }

      try {
        const activeServer = typeof getServer === 'function' ? getServer() : null;
        if (activeServer && typeof activeServer.close === 'function') {
          await new Promise((resolve) => {
            activeServer.close((err) => {
              if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') {
                hadError = true;
                logger.error('[Shutdown] Error closing HTTP server:', sanitizeShutdownError(err));
              }
              resolve();
            });
            if (typeof activeServer.closeIdleConnections === 'function') {
              activeServer.closeIdleConnections();
            }
          });
        }

        if (store && typeof store.close === 'function') {
          try {
            await store.close();
          } catch (err) {
            hadError = true;
            logger.error('[Shutdown] Error closing session store:', sanitizeShutdownError(err));
          }
        }

        if (dbPool && typeof dbPool.end === 'function') {
          try {
            await dbPool.end();
          } catch (err) {
            hadError = true;
            logger.error('[Shutdown] Error closing DB pool:', sanitizeShutdownError(err));
          }
        }
      } finally {
        clearTimeout(failsafeTimer);
      }

      if (!forcedExit) {
        exit(hadError ? 1 : 0);
      }
    })();

    return shutdownPromise;
  };
}

async function startServer() {
  try {
    const dbStatus = await verifyDatabaseConnection();
    console.log(
      `[DB] Connected (${dbStatus.appliedMigrationsCount} migrations recorded).`
    );

    server = app.listen(env.port, () => {
      console.log(`[Server] Running in ${env.nodeEnv} mode on port ${env.port}`);
    });
  } catch (err) {
    console.error('[Startup Error] Failed to initialize server:', sanitizeShutdownError(err));
    process.exit(1);
  }
}

const shutdown = createShutdownHandler({
  getServer: () => server,
  sessionStore,
  pool,
});

if (require.main === module) {
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  startServer();
}

module.exports = {
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  sanitizeShutdownError,
  createShutdownHandler,
  startServer,
};
