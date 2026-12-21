/**
 * Developer Report Routes - November Trainee Access Statistics
 * Tracks trainee portal access for Nov 1-30, calculates % of 25% target
 */

const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');

/**
 * GET /api/admin/developer-report/november-stats
 * Returns trainee portal access statistics for a specified date range
 * Defaults to November 1-30, 2026
 * 
 * Query Parameters:
 * - startDate: YYYY-MM-DD (default: 2026-11-01)
 * - endDate: YYYY-MM-DD (default: 2026-11-30)
 * 
 * Returns:
 * {
 *   totalActive: number,      // Total active trainee
 *   accessedNov: number,      // Trainee who accessed in period
 *   percentage: number,       // % of total (accessed / totalActive * 100)
 *   target: 25,               // Target %
 *   metTarget: boolean,       // percentage >= target
 *   breakdownByBranch: []     // breakdown per cabang
 * }
 */
router.get('/november-stats', async (req, res) => {
  try {
    // Parse date parameters with defaults
    const { startDate = '2026-11-01', endDate = '2026-11-30' } = req.query;

    // Validate date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Use YYYY-MM-DD',
      });
    }

    // 1. Total trainee with valid membership
    const totalRes = await db.query(`
      SELECT COUNT(DISTINCT ID) as total 
      FROM credential_portal 
      WHERE \`MEMBERSHIP STATUS\` = 'active'
    `);
    const totalActive = parseInt(totalRes.rows[0]?.total || 0, 10);

    // 2. Trainee who accessed portal within date range
    const novRes = await db.query(`
      SELECT COUNT(DISTINCT ID) as accessed
      FROM credential_portal
      WHERE \`MEMBERSHIP STATUS\` = 'active'
      AND \`EXPIRY DATE\` > CURDATE()
      AND updated_at >= ?
      AND updated_at < DATE_ADD(?, INTERVAL 1 DAY)
    `, [startDate, endDate]);
    const accessedNov = parseInt(novRes.rows[0]?.accessed || 0, 10);

    // 3. Calculate percentage
    const percentage = totalActive > 0 ? (accessedNov / totalActive) * 100 : 0;
    const target = 25;
    const metTarget = percentage >= target;

    // 4. Breakdown by branch
    const breakdownRes = await db.query(`
      SELECT 
        CABANG as branch,
        COUNT(DISTINCT ID) as total,
        COUNT(DISTINCT CASE 
          WHEN updated_at >= ? 
          AND updated_at < DATE_ADD(?, INTERVAL 1 DAY)
          THEN ID 
        END) as accessed
      FROM credential_portal
      WHERE \`MEMBERSHIP STATUS\` = 'active'
      GROUP BY CABANG
      ORDER BY branch
    `, [startDate, endDate]);

    const breakdown = breakdownRes.rows.map(row => ({
      branch: row.branch || 'Unknown',
      total: parseInt(row.total, 10),
      accessed: parseInt(row.accessed, 10),
      percentage: row.total > 0 ? (parseInt(row.accessed, 10) / parseInt(row.total, 10)) * 100 : 0
    }));

    // Determine period label
    let monthLabel = 'Periode Kustom';
    if (startDate === '2026-11-01' && endDate === '2026-11-30') {
      monthLabel = 'November 2026';
    }

    return res.json({
      success: true,
      totalActive,
      accessedNov,
      percentage: Math.round(percentage * 100) / 100,
      target,
      metTarget,
      breakdownByBranch: breakdown,
      month: monthLabel,
      dateRange: {
        start: startDate,
        end: endDate
      }
    });

  } catch (error) {
    console.error('Error in november-stats:', error);
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
