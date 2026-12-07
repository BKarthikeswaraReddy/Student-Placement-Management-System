'use strict';

const env = require('./config/env');
const { pool, verifyDatabaseConnection } = require('./config/db');
const { sessionStore } = require('./config/session');
const app = require('./app');

let server;

async function startServer() {
  try {
    const dbStatus = await verifyDatabaseConnection();
    console.log(
      `[DB] Connected to "${dbStatus.database}" (${dbStatus.appliedMigrationsCount} migrations recorded).`
    );

    server = app.listen(env.port, () => {
      console.log(`[Server] Running in ${env.nodeEnv} mode on http://localhost:${env.port}`);
    });
  } catch (err) {
    console.error('[Startup Error] Failed to initialize server:', err.message);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }

  try {
    if (typeof sessionStore.close === 'function') {
      await sessionStore.close();
    }
  } catch (err) {
    console.error('[Shutdown] Error closing session store:', err.message);
  }

  try {
    await pool.end();
  } catch (err) {
    console.error('[Shutdown] Error closing DB pool:', err.message);
  }

  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
