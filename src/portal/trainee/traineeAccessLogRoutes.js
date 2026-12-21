const express = require('express');
const db = require('../../db/neonClient');

const router = express.Router();

/**
 * POST /api/portal/trainee/log-access
 * Log trainee access when they interact with portal
 * 
 * Body:
 * {
 *   traineeId: string,
 *   traineeName?: string,
 *   cabang?: string,
 *   pagePath?: string,
 *   ipAddress?: string,
 *   userAgent?: string
 * }
 */
router.post('/log-access', async (req, res) => {
  try {
    const {
      traineeId,
      traineeName = '',
      cabang = '',
      pagePath = '/',
      ipAddress = '',
      userAgent = '',
    } = req.body;

    if (!traineeId) {
      return res.status(400).json({
        success: false,
        message: 'traineeId is required',
      });
    }

    await db.query(
      `INSERT INTO trainee_portal_access_logs 
       (trainee_id, trainee_name, cabang, access_time, ip_address, user_agent, page_path)
       VALUES (?, ?, ?, NOW(), ?, ?, ?)`,
      [traineeId, traineeName, cabang, ipAddress, userAgent, pagePath]
    );

    res.json({
      success: true,
      message: 'Access logged successfully',
    });
  } catch (error) {
    console.error('Error logging trainee access:', error);
    res.status(500).json({
      success: false,
      message: 'Error logging access',
      error: error.message,
    });
  }
});

/**
 * GET /api/portal/trainee/access-count
 * Get trainee access count for date range
 * 
 * Query Parameters:
 * - startDate: YYYY-MM-DD (default: 2026-11-01)
 * - endDate: YYYY-MM-DD (default: 2026-11-30)
 */
router.get('/access-count', async (req, res) => {
  try {
    const { startDate = '2026-11-01', endDate = '2026-11-30' } = req.query;

    // Validate date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Use YYYY-MM-DD',
      });
    }

    // Total unique trainee who accessed portal in period
    const accessRes = await db.query(`
      SELECT COUNT(DISTINCT trainee_id) as total_accessed
      FROM trainee_portal_access_logs
      WHERE access_time >= ?
      AND access_time < DATE_ADD(?, INTERVAL 1 DAY)
    `, [startDate, endDate]);

    const totalAccessed = parseInt(accessRes.rows[0]?.total_accessed || 0, 10);

    // Breakdown by cabang
    const breakdownRes = await db.query(`
      SELECT 
        cabang,
        COUNT(DISTINCT trainee_id) as total
      FROM trainee_portal_access_logs
      WHERE access_time >= ?
      AND access_time < DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY cabang
      ORDER BY cabang
    `, [startDate, endDate]);

    const breakdown = breakdownRes.rows.map(row => ({
      cabang: row.cabang || 'Unknown',
      totalAccessed: parseInt(row.total, 10),
    }));

    res.json({
      success: true,
      startDate,
      endDate,
      totalAccessed,
      breakdown,
    });
  } catch (error) {
    console.error('Error fetching access count:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching access count',
      error: error.message,
    });
  }
});

module.exports = router;
