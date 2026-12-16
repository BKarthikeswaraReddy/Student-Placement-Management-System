'use strict';

const { pool, checkDatabaseReadiness } = require('../config/db');

async function getHealth(_req, res) {
  try {
    const ready = await checkDatabaseReadiness();
    if (!ready) {
      return res.status(503).json({
        success: false,
        error: {
          message: 'Service temporarily unavailable.',
        },
        data: {
          status: 'degraded',
          database: 'unavailable',
          timestamp: new Date().toISOString(),
        },
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        status: 'ok',
        database: 'ready',
        timestamp: new Date().toISOString(),
      },
    });
  } catch {
    return res.status(503).json({
      success: false,
      error: {
        message: 'Service temporarily unavailable.',
      },
      data: {
        status: 'degraded',
        database: 'unavailable',
        timestamp: new Date().toISOString(),
      },
    });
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
