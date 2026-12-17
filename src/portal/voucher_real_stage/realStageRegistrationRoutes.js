const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');
const {
  normalizeRegistration,
  formatRegistrationRow,
} = require('./realStageRegistration');

/**
 * Real Stage portal registration sync.
 * Separate table from voucher_real_stage so the n8n/sheet voucher sync
 * never overwrites trainee-submitted form data.
 */

async function ensureRegistrationTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS realstage_registration (
        id INT AUTO_INCREMENT PRIMARY KEY,
        registration_id VARCHAR(64) NOT NULL UNIQUE,
        trainee_name VARCHAR(255),
        id_trainee VARCHAR(64),
        branch VARCHAR(120),
        level VARCHAR(120),
        schedule_date VARCHAR(120),
        session VARCHAR(64),
        status VARCHAR(64),
        submitted_at VARCHAR(40),
        payload LONGTEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
  } catch (err) {
    console.error('[Real Stage Registration] ensure table error:', err.message);
    throw err;
  }
}

// POST /register — dipanggil form portal /realstage
router.post('/register', async (req, res) => {
  let normalized;
  try {
    normalized = normalizeRegistration(req.body);
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }

  try {
    await ensureRegistrationTable();

    const payloadJson = JSON.stringify(normalized.details);
    const values = [
      normalized.registrationId,
      normalized.traineeName,
      normalized.idTrainee,
      normalized.branch,
      normalized.level,
      normalized.scheduleDate,
      normalized.session,
      normalized.status,
      normalized.submittedAt,
      payloadJson,
    ];

    await db.query(`
      INSERT INTO realstage_registration (
        registration_id, trainee_name, id_trainee, branch, level,
        schedule_date, session, status, submitted_at, payload
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (registration_id) DO UPDATE SET
        trainee_name = EXCLUDED."trainee_name",
        id_trainee = EXCLUDED."id_trainee",
        branch = EXCLUDED."branch",
        level = EXCLUDED."level",
        schedule_date = EXCLUDED."schedule_date",
        session = EXCLUDED."session",
        status = EXCLUDED."status",
        submitted_at = EXCLUDED."submitted_at",
        payload = EXCLUDED."payload"
    `, values);

    const saved = await db.query(
      'SELECT * FROM realstage_registration WHERE registration_id = $1 LIMIT 1',
      [normalized.registrationId]
    );

    return res.status(201).json({
      success: true,
      message: 'Pendaftaran Real Stage tersinkron ke database SMLONE.',
      data: formatRegistrationRow(saved.rows[0] || normalized),
    });
  } catch (err) {
    console.error('[Real Stage Registration] POST error:', err.message);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /registrations — dipakai admin portal (tab Real Stage)
router.get('/registrations', async (req, res) => {
  try {
    await ensureRegistrationTable();

    const rawLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 200;

    const result = await db.query(
      'SELECT * FROM realstage_registration ORDER BY submitted_at DESC, id DESC LIMIT $1',
      [limit]
    );

    const data = result.rows.map(formatRegistrationRow);
    return res.json({
      success: true,
      message: 'Berhasil mengambil pendaftaran Real Stage dari portal.',
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[Real Stage Registration] GET list error:', err.message);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /registrations/:registrationId
router.get('/registrations/:registrationId', async (req, res) => {
  try {
    await ensureRegistrationTable();

    const result = await db.query(
      'SELECT * FROM realstage_registration WHERE registration_id = $1 LIMIT 1',
      [req.params.registrationId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan.' });
    }

    return res.json({ success: true, data: formatRegistrationRow(result.rows[0]) });
  } catch (err) {
    console.error('[Real Stage Registration] GET detail error:', err.message);
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
