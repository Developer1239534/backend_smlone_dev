/**
 * Developer Report Routes - November Trainee Access Statistics
 * Tracks trainee portal access for Nov 1-30, calculates % of 25% target
 */

const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');

/**
 * GET /api/admin/developer-report/november-stats
 * Returns:
 * {
 *   totalActive: number,      // Total active trainee
 *   accessedNov: number,      // Trainee who accessed Nov 1-30
 *   percentage: number,       // % of total (accessedNov / totalActive * 100)
 *   target: 25,               // Target %
 *   metTarget: boolean,       // percentage >= target
 *   breakdownByBranch: []     // Optional: breakdown per cabang
 * }
 */
router.get('/november-stats', async (req, res) => {
  try {
    // 1. Total trainee with valid membership
    const totalRes = await db.query(`
      SELECT COUNT(DISTINCT ID) as total 
      FROM credential_portal 
      WHERE \`MEMBERSHIP STATUS\` = 'active'
    `);
    const totalActive = parseInt(totalRes.rows[0]?.total || 0, 10);

    // 2. Trainee who accessed portal Nov 1-30 (last_login exists & in Nov)
    const novRes = await db.query(`
      SELECT COUNT(DISTINCT ID) as accessed
      FROM credential_portal
      WHERE \`MEMBERSHIP STATUS\` = 'active'
      AND \`EXPIRY DATE\` > CURDATE()
      AND YEAR(updated_at) = 2026 
      AND MONTH(updated_at) = 11
    `);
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
          WHEN YEAR(updated_at) = 2026 AND MONTH(updated_at) = 11
          THEN ID 
        END) as accessed
      FROM credential_portal
      WHERE \`MEMBERSHIP STATUS\` = 'active'
      GROUP BY CABANG
      ORDER BY branch
    `);

    const breakdown = breakdownRes.rows.map(row => ({
      branch: row.branch || 'Unknown',
      total: parseInt(row.total, 10),
      accessed: parseInt(row.accessed, 10),
      percentage: row.total > 0 ? (parseInt(row.accessed, 10) / parseInt(row.total, 10)) * 100 : 0
    }));

    return res.json({
      success: true,
      totalActive,
      accessedNov,
      percentage: Math.round(percentage * 100) / 100, // Round to 2 decimals
      target,
      metTarget,
      breakdownByBranch: breakdown,
      month: 'November 2026',
      dateRange: {
        start: '2026-11-01',
        end: '2026-11-30'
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
