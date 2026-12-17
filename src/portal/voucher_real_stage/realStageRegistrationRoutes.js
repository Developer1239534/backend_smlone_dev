const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');
const {
  normalizeRegistration,
  formatRegistrationRow,
  mergeRegistrationUpdate,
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

// PUT /registrations/:registrationId — edit dari admin (tanpa mengosongkan field lain)
router.put('/registrations/:registrationId', async (req, res) => {
  const registrationId = req.params.registrationId;
  try {
    await ensureRegistrationTable();

    const existing = await db.query(
      'SELECT * FROM realstage_registration WHERE registration_id = $1 LIMIT 1',
      [registrationId]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan.' });
    }

    let merged;
    try {
      merged = mergeRegistrationUpdate(existing.rows[0], req.body, new Date());
    } catch (err) {
      return res.status(400).json({ success: false, message: err.message });
    }

    const payloadJson = JSON.stringify(merged.details);
    await db.query(
      `UPDATE realstage_registration SET
        trainee_name = CASE WHEN $1 <> '' THEN $1 ELSE trainee_name END,
        id_trainee = CASE WHEN $3 <> '' THEN $3 ELSE id_trainee END,
        branch = CASE WHEN $5 <> '' THEN $5 ELSE branch END,
        level = CASE WHEN $7 <> '' THEN $7 ELSE level END,
        schedule_date = CASE WHEN $9 <> '' THEN $9 ELSE schedule_date END,
        session = CASE WHEN $11 <> '' THEN $11 ELSE session END,
        status = CASE WHEN $13 <> '' THEN $13 ELSE status END,
        submitted_at = CASE WHEN $15 <> '' THEN $15 ELSE submitted_at END,
        payload = $17
       WHERE registration_id = $18`,
      [
        merged.traineeName, merged.traineeName,
        merged.idTrainee, merged.idTrainee,
        merged.branch, merged.branch,
        merged.level, merged.level,
        merged.scheduleDate, merged.scheduleDate,
        merged.session, merged.session,
        merged.status, merged.status,
        merged.submittedAt, merged.submittedAt,
        payloadJson,
        registrationId,
      ]
    );

    const saved = await db.query(
      'SELECT * FROM realstage_registration WHERE registration_id = $1 LIMIT 1',
      [registrationId]
    );
    return res.json({
      success: true,
      message: 'Pendaftaran Real Stage berhasil diperbarui.',
      data: formatRegistrationRow(saved.rows[0] || existing.rows[0]),
    });
  } catch (err) {
    console.error('[Real Stage Registration] PUT error:', err.message);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /registrations/:registrationId — hapus pendaftaran dari admin
router.delete('/registrations/:registrationId', async (req, res) => {
  const registrationId = req.params.registrationId;
  try {
    await ensureRegistrationTable();

    const result = await db.query(
      'DELETE FROM realstage_registration WHERE registration_id = $1',
      [registrationId]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan.' });
    }

    return res.json({
      success: true,
      message: 'Pendaftaran Real Stage berhasil dihapus.',
      data: { registrationId },
    });
  } catch (err) {
    console.error('[Real Stage Registration] DELETE error:', err.message);
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
