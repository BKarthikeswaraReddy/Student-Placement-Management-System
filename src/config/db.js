'use strict';

const mysql = require('mysql2/promise');
const env = require('./env');

const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1']);

function createPoolConfig(envConfig = env) {
  const isLocalDevelopmentDb =
    envConfig.nodeEnv === 'development' &&
    LOCAL_DB_HOSTS.has(String(envConfig.db.host || '').toLowerCase());

  const config = {
    host: envConfig.db.host,
    port: envConfig.db.port,
    user: envConfig.db.user,
    password: envConfig.db.password,
    database: envConfig.db.database,
    waitForConnections: true,
    connectionLimit: envConfig.db.connectionLimit,
    queueLimit: 0,
    decimalNumbers: true,
    charset: 'utf8mb4',
  };

  if (envConfig.db.ssl) {
    config.ssl = { ...envConfig.db.ssl };
  } else if (isLocalDevelopmentDb) {
    // Enabled ONLY for local development over localhost/127.0.0.1 when TLS is disabled.
    // Production must enable verified TLS via DB_SSL=true (and DB_SSL_CA / DB_SSL_CA_PATH).
    config.allowPublicKeyRetrieval = true;
  }

  return config;
}

const pool = mysql.createPool(createPoolConfig(env));

/**
 * Lightweight readiness check for `/api/health`.
 * Executes a single read-only query (`SELECT 1`) with zero internal schema metadata exposure.
 */
async function checkDatabaseReadiness() {
  const [rows] = await pool.query('SELECT 1 AS ok');
  return rows[0]?.ok === 1;
}

/**
 * Verifies database connectivity and confirms the expected database & migrations
 * for internal startup diagnostics only. Read-only: executes zero DDL or DML.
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
  createPoolConfig,
  checkDatabaseReadiness,
  verifyDatabaseConnection,
};
