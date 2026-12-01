const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');
const { logPortalLogin } = require('../../utils/discordPortalLogger');

// Helper to ensure credential_portal table exists
async function ensureCredentialPortalTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS credential_portal (
        "ID"                VARCHAR(255) PRIMARY KEY,
        "Name"              VARCHAR(255),
        "MEMBERSHIP STATUS" VARCHAR(255),
        "Password"          VARCHAR(255),
        "CABANG"            VARCHAR(255),
        "Program"           VARCHAR(255),
        created_at          TIMESTAMP,
        updated_at          TIMESTAMP
      );
    `);
    // Ensure columns exist if table was created previously without them
    await db.query(`ALTER TABLE credential_portal ADD COLUMN IF NOT EXISTS "CABANG" VARCHAR(255);`).catch(() => {});
    await db.query(`ALTER TABLE credential_portal ADD COLUMN IF NOT EXISTS "Program" VARCHAR(255);`).catch(() => {});
    await db.query(`ALTER TABLE credential_portal ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;`).catch(() => {});
    await db.query(`ALTER TABLE credential_portal ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;`).catch(() => {});
  } catch (err) {
    console.error('[Credential Portal] Ensure table error:', err.message);
  }
}

// 1. GET / - Ambil semua data Credential Portal
// 1b. GET /audit/password-changes - Audit Trainee yang ganti password
router.get('/audit/password-changes', async (req, res) => {
  try {
    const { all, search, limit, offset } = req.query;
    let whereConditions = [];
    let params = [];

    if (all !== 'true' && (!search || !search.trim())) {
      whereConditions.push(`(c.Password != CONCAT('SML', c.ID) OR (c.updated_at IS NOT NULL AND c.created_at IS NOT NULL AND TIMESTAMPDIFF(SECOND, c.created_at, c.updated_at) > 60))`);
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      const pIdx = params.length;
      whereConditions.push(`(c.ID ILIKE $${pIdx} OR c.Name ILIKE $${pIdx} OR c.Password ILIKE $${pIdx} OR p.Program ILIKE $${pIdx})`);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    let limitClause = '';
    if (limit) {
      const parsedLimit = parseInt(limit, 10);
      if (!isNaN(parsedLimit) && parsedLimit > 0) {
        params.push(parsedLimit);
        limitClause = ` LIMIT $${params.length}`;
        if (offset) {
          const parsedOffset = parseInt(offset, 10);
          if (!isNaN(parsedOffset) && parsedOffset >= 0) {
            params.push(parsedOffset);
            limitClause += ` OFFSET $${params.length}`;
          }
        }
      }
    }

    const query = `
      SELECT 
        c.ID AS id,
        c.Name AS name,
        p.Program AS program,
        p.avatar_url AS avatar_url,
        CONCAT('SML', c.ID) AS default_password,
        c.Password AS current_password,
        c.created_at,
        c.updated_at,
        CASE 
          WHEN c.Password != CONCAT('SML', c.ID) THEN 1 
          ELSE 0 
        END AS is_custom_password
      FROM credential_portal c
      LEFT JOIN profile_trainee p ON c.ID = p.ID
      ${whereClause}
      ORDER BY 
        CASE 
          WHEN p.avatar_url IS NOT NULL AND p.avatar_url != '' THEN 1 
          ELSE 0 
        END DESC, 
        c.updated_at DESC
      ${limitClause};
    `;
    const result = await db.query(query, params);
    return res.status(200).json({
      success: true,
      message: 'Berhasil mengambil daftar kata sandi trainee.',
      total: result.rows.length,
      data: result.rows
    });
  } catch (error) {
    console.error('[Credential Portal] GET /audit/password-changes error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil data audit kata sandi.',
      error: error.message
    });
  }
});

router.get('/', async (req, res) => {
  try {
    await ensureCredentialPortalTable();
    const { search } = req.query;
    let query = 'SELECT "ID", "Name", "MEMBERSHIP STATUS" FROM credential_portal';
    let params = [];

    if (search) {
      query += ' WHERE "ID" ILIKE $1 OR "Name" ILIKE $1 OR "MEMBERSHIP STATUS" ILIKE $1';
      params.push(`%${search}%`);
    }

    query += ' ORDER BY "ID" ASC';

    const result = await db.query(query, params);
    
    return res.status(200).json({
      success: true,
      message: 'Berhasil mengambil semua data Credential Portal.',
      total: result.rows.length,
      data: result.rows
    });
  } catch (error) {
    console.error('[Credential Portal] GET / error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil data Credential Portal dari database.',
      error: error.message
    });
  }
});

// 2. GET /:id - Ambil satu data Credential Portal berdasarkan ID
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
  const userAgent = req.headers['user-agent'] || '';

  try {
    const result = await db.query(
      'SELECT "ID", "Name", "MEMBERSHIP STATUS", "Password" FROM credential_portal WHERE "ID" = $1 LIMIT 1',
      [id]
    );

    if (result.rows.length === 0) {
      setImmediate(() => {
        logPortalLogin({
          traineeId: id,
          traineeName: 'Unknown',
          success: false,
          statusText: 'ID Trainee tidak terdaftar',
          ip: clientIp,
          userAgent
        });
      });

      return res.status(404).json({
        success: false,
        message: `Data Credential Portal dengan ID: "${id}" tidak ditemukan.`
      });
    }

    const row = result.rows[0];

    setImmediate(() => {
      logPortalLogin({
        traineeId: row["ID"],
        traineeName: row["Name"],
        success: true,
        statusText: 'Permintaan Login Portal HP/Web',
        ip: clientIp,
        userAgent
      });
    });

    return res.status(200).json({
      success: true,
      message: `Berhasil mengambil data Credential Portal ID: ${id}.`,
      data: {
        ID: row["ID"],
        Name: row["Name"],
        "MEMBERSHIP STATUS": row["MEMBERSHIP STATUS"],
        Password: row["Password"]
      }
    });
  } catch (error) {
    console.error('[Credential Portal] GET /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil detail data dari database.',
      error: error.message
    });
  }
});

// 3. POST / - Tambah data baru (Single Item)
router.post('/', async (req, res) => {
  try {
    const { ID, id, Name, name, "MEMBERSHIP STATUS": membership_status_raw, membership_status, Password, password } = req.body;

    const finalId = String(ID ?? id ?? '').trim();
    const finalName = String(Name ?? name ?? '').trim();
    const finalStatus = String(membership_status_raw ?? membership_status ?? '').trim();
    const finalPassword = String(Password ?? password ?? '').trim();

    if (!finalId) {
      return res.status(400).json({
        success: false,
        message: 'Kolom "ID" wajib diisi.'
      });
    }

    const insertResult = await db.query(`
      INSERT INTO credential_portal ("ID", "Name", "MEMBERSHIP STATUS", "Password")
      VALUES ($1, $2, $3, $4)
      ON CONFLICT ("ID") DO UPDATE 
      SET "Name" = EXCLUDED."Name",
          "MEMBERSHIP STATUS" = EXCLUDED."MEMBERSHIP STATUS",
          "Password" = EXCLUDED."Password"
      RETURNING *;
    `, [finalId, finalName, finalStatus, finalPassword]);

    return res.status(201).json({
      success: true,
      message: 'Data Credential Portal berhasil disimpan/diperbarui.',
      data: insertResult.rows[0]
    });
  } catch (error) {
    console.error('[Credential Portal] POST / error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan data baru ke database.',
      error: error.message
    });
  }
});

// 4. POST /push - Bulk Insert / Upsert (Cocok untuk sinkronisasi n8n / Sheets / Array JSON)
router.post('/push', async (req, res) => {
  try {
    let data = req.body;

    if (!Array.isArray(data)) {
      data = [data];
    }

    if (data.length === 0) {
      return res.status(400).json({ success: false, message: 'Data array kosong.' });
    }

    let insertedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    const errors = [];

    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row || typeof row !== 'object') {
        skippedCount++;
        continue;
      }

      const id = String(row['ID'] ?? row['id'] ?? '').trim();
      const name = String(row['Name'] ?? row['name'] ?? row['Nama'] ?? row['nama'] ?? '').trim();
      const membershipStatus = String(row['MEMBERSHIP STATUS'] ?? row['Membership Status'] ?? row['membership_status'] ?? row['membership'] ?? '').trim();
      const password = String(row['Password'] ?? row['password'] ?? '').trim();

      if (!id) {
        skippedCount++;
        continue;
      }

      try {
        await db.query(`
          INSERT INTO credential_portal ("ID", "Name", "MEMBERSHIP STATUS", "Password")
          VALUES ($1, $2, $3, $4)
          ON CONFLICT ("ID") DO UPDATE 
          SET "Name" = EXCLUDED."Name",
              "MEMBERSHIP STATUS" = EXCLUDED."MEMBERSHIP STATUS",
              "Password" = EXCLUDED."Password";
        `, [id, name, membershipStatus, password]);
        insertedCount++;
      } catch (rowError) {
        errorCount++;
        errors.push({ index: i, id, error: rowError.message });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Sinkronisasi selesai. Berhasil: ${insertedCount}, Dilewati: ${skippedCount}, Gagal: ${errorCount}`,
      details: { insertedCount, skippedCount, errorCount, errors }
    });
  } catch (error) {
    console.error('[Credential Portal] POST /push error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan internal saat bulk push.',
      error: error.message
    });
  }
});

// 5. PUT /:id - Update data Credential Portal berdasarkan ID
router.put('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const { Name, name, "MEMBERSHIP STATUS": membership_status_raw, membership_status, Password, password } = req.body;

    const finalName = Name ?? name;
    const finalStatus = membership_status_raw ?? membership_status;
    const finalPassword = Password ?? password;

    const checkRes = await db.query('SELECT * FROM credential_portal WHERE "ID" = $1', [id]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Data dengan ID: "${id}" tidak ditemukan.`
      });
    }

    const existing = checkRes.rows[0];
    const updateName = finalName !== undefined ? String(finalName).trim() : existing["Name"];
    const updateStatus = finalStatus !== undefined ? String(finalStatus).trim() : existing["MEMBERSHIP STATUS"];
    const updatePass = finalPassword !== undefined ? String(finalPassword).trim() : existing["Password"];

    const updateRes = await db.query(`
      UPDATE credential_portal
      SET "Name" = $2, "MEMBERSHIP STATUS" = $3, "Password" = $4, updated_at = NOW()
      WHERE "ID" = $1
      RETURNING *;
    `, [id, updateName, updateStatus, updatePass]);

    const finalRes = await db.query('SELECT * FROM credential_portal WHERE "ID" = $1', [id]);
    const updatedRow = finalRes.rows[0] || updateRes.rows[0];

    return res.status(200).json({
      success: true,
      message: `Data ID: ${id} berhasil diperbarui.`,
      data: updatedRow
    });
  } catch (error) {
    console.error('[Credential Portal] PUT /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui data.',
      error: error.message
    });
  }
});

// 6. DELETE /:id - Hapus data berdasarkan ID
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const deleteRes = await db.query(
      'DELETE FROM credential_portal WHERE "ID" = $1 RETURNING *;',
      [id]
    );

    if (deleteRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Tidak ditemukan data dengan ID: "${id}".`
      });
    }

    return res.status(200).json({
      success: true,
      message: `Data Credential Portal ID: ${id} berhasil dihapus.`,
      deleted: deleteRes.rows[0]
    });
  } catch (error) {
    console.error('[Credential Portal] DELETE /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal menghapus data.',
      error: error.message
    });
  }
});

module.exports = router;
