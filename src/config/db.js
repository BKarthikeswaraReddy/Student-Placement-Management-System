'use strict';

const mysql = require('mysql2/promise');
const env = require('./env');

const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1']);

const isLocalDevelopmentDb =
  env.nodeEnv === 'development' && LOCAL_DB_HOSTS.has(env.db.host.toLowerCase());

const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  waitForConnections: true,
  connectionLimit: env.db.connectionLimit,
  queueLimit: 0,
  decimalNumbers: true,
  charset: 'utf8mb4',
  // Enabled ONLY for local development over localhost/127.0.0.1.
  // Production must use TLS (ssl) or a pinned serverPublicKey instead.
  ...(isLocalDevelopmentDb ? { allowPublicKeyRetrieval: true } : {}),
});

/**
 * Verifies database connectivity and confirms the expected database & migrations.
 * Read-only: executes zero DDL or DML.
 */
async function verifyDatabaseConnection() {
  const [rows] = await pool.query('SELECT 1 AS ok, DATABASE() AS active_database');
  const [migrations] = await pool.query(
    'SELECT migration_id, migration_name, applied_at FROM schema_migrations ORDER BY migration_id'
  );

  return {
    connected: rows[0]?.ok === 1,
    database: rows[0]?.active_database || null,
    appliedMigrationsCount: migrations.length,
  };
}

module.exports = {
  pool,
  verifyDatabaseConnection,
};
