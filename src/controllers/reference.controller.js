'use strict';

const { pool, verifyDatabaseConnection } = require('../config/db');

async function getHealth(req, res, next) {
  try {
    const dbStatus = await verifyDatabaseConnection();
    return res.status(200).json({
      success: true,
      data: {
        status: 'ok',
        database: dbStatus.database,
        connected: dbStatus.connected,
        appliedMigrationsCount: dbStatus.appliedMigrationsCount,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function listDepartments(req, res, next) {
  try {
    const [rows] = await pool.query(
      'SELECT department_id, department_name FROM departments ORDER BY department_name ASC'
    );
    return res.status(200).json({
      success: true,
      data: rows,
    });
  } catch (err) {
    return next(err);
  }
}

async function listSkills(req, res, next) {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    let rows;
    if (search.length > 0) {
      const pattern = `%${search}%`;
      [rows] = await pool.query(
        `SELECT skill_id, skill_name, category
         FROM skills
         WHERE skill_name LIKE ? OR category LIKE ?
         ORDER BY skill_name ASC
         LIMIT 100`,
        [pattern, pattern]
      );
    } else {
      [rows] = await pool.query(
        `SELECT skill_id, skill_name, category
         FROM skills
         ORDER BY skill_name ASC
         LIMIT 100`
      );
    }

    return res.status(200).json({
      success: true,
      data: rows,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getHealth,
  listDepartments,
  listSkills,
};
