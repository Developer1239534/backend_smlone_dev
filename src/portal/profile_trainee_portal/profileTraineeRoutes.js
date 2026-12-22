const express = require('express');
const router = express.Router();
const db = require('../../db/neonClient');

function parseExcelDate(val) {
  if (!val) return '31 Des 2026';
  const str = String(val).trim();
  const num = Number(str);
  if (!isNaN(num) && num > 30000 && num < 60000) {
    const d = new Date(Date.UTC(1899, 11, 30) + num * 86400000);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const day = String(d.getUTCDate()).padStart(2, '0');
    const month = months[d.getUTCMonth()];
    const year = d.getUTCFullYear();
    return `${day} ${month} ${year}`;
  }
  return str.replace(/\b(\d{2})$/, '20$1');
}

// Anti-cache middleware agar data profil trainee selalu real-time
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

/**
 * ============================================================
 * ROUTE: Profile Trainee Portal (/api/profile-trainee & /api/portal/profile-trainee)
 * HANYA 22 Kolom Resmi Sesuai Permintaan:
 * 1. Class
 * 2. Day
 * 3. Time
 * 4. Room
 * 5. Branch
 * 6. ID (Primary Key)
 * 7. Name
 * 8. Level
 * 9. HOUSE
 * 10. House Role
 * 11. Trainee Homeroom
 * 12. Homeroom kelas
 * 13. Trainer
 * 14. MEMBERSHIP
 * 15. EXPIRY DATE
 * 16. FIRST ENROLL
 * 17. Date of Birth
 * 18. Class in School
 * 19. Parents Email Account
 * 20. Parent WhatsApp Number
 * 21. Trainee WhatsApp Number
 * 22. School Name
 * ============================================================
 */

// Helper to ensure profile_trainee table exists: 22 kolom resmi dari sheet + kolom khusus PORTAL
// Kolom portal (profile_name, name_confirmed_at) DIISI MANUAL oleh trainee di /profile, bukan dari main sheet.
async function ensureProfileTraineeTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS profile_trainee (
        "Class"                   VARCHAR(100),
        "Program"                 VARCHAR(100),
        "Day"                     VARCHAR(50),
        "Time"                    VARCHAR(50),
        "Room"                    VARCHAR(100),
        "Branch"                  VARCHAR(100),
        "ID"                      VARCHAR(255) PRIMARY KEY,
        "Name"                    VARCHAR(255),
        "Level"                   VARCHAR(100),
        "HOUSE"                   VARCHAR(100),
        "House Role"              VARCHAR(100),
        "Trainee Homeroom"        VARCHAR(255),
        "Homeroom kelas"          VARCHAR(100),
        "Trainer"                 VARCHAR(255),
        "MEMBERSHIP"              VARCHAR(100),
        "EXPIRY DATE"             TEXT,
        "FIRST ENROLL"            TEXT,
        "Date of Birth"           TEXT,
        "Class in School"         VARCHAR(100),
        "Parents Email Account"   VARCHAR(255),
        "Parent WhatsApp Number"  VARCHAR(100),
        "Trainee WhatsApp Number" VARCHAR(100),
        "School Name"             VARCHAR(255),
        "profile_name"            VARCHAR(255),
        "name_confirmed_at"       DATETIME,
        "avatar_url"              TEXT,
        "updated_at"              TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);

    // Pastikan kolom khusus portal tersedia (idempotent)
    await ensurePortalProfileColumns();
  } catch (err) {
    console.error('[Profile Trainee] Ensure table error:', err.message);
  }
}

// Kolom khusus PORTAL: profile_name (nama diisi sendiri oleh trainee) + name_confirmed_at (single-fill lock)
// Sengaja TIDAK diambil dari main sheet agar nama resmi portal murni input trainee.
async function ensurePortalProfileColumns() {
  const portalColumns = [
    ['profile_name', 'VARCHAR(255) NULL'],
    ['name_confirmed_at', 'DATETIME NULL']
  ];
  for (const [colName, colDef] of portalColumns) {
    try {
      await db.query(`ALTER TABLE profile_trainee ADD COLUMN "${colName}" ${colDef}`);
      console.log(`[Profile Trainee] Kolom portal ditambahkan: ${colName}`);
    } catch (err) {
      if (!/duplicate column/i.test(String(err.message || ''))) {
        console.error(`[Profile Trainee] Gagal ALTER kolom ${colName}:`, err.message);
      }
    }
  }
}

// Ensure hanya dijalankan sekali saat boot (bukan per request)
let ensureProfilePromise = null;
function ensureProfileOnce() {
  if (!ensureProfilePromise) {
    ensureProfilePromise = ensureProfileTraineeTable().catch(err => {
      console.error('[Profile Trainee] Ensure table error:', err.message);
    });
  }
  return ensureProfilePromise;
}
ensureProfileOnce(); // prewarm boot-only

// Format row untuk menghasilkan kolom resmi dan alias kompatibilitas frontend
function formatProfileRow(row) {
  const isApprentice = String(row["Program"] ?? '').toLowerCase().trim() === 'apprentice';
  const gptVal = isApprentice ? '0' : (row["Gold Point per Term"] ?? row["gold_point_term"] ?? '0');
  const q2Val = isApprentice ? '0' : (row["Gold Term Q2"] ?? row["gold_term_q2"] ?? '0');
  const q3Val = isApprentice ? '0' : (row["Gold Term Q3"] ?? row["gold_term_q3"] ?? '0');

  let rawProg = String(row["Program"] ?? '').trim();
  if (/junior/i.test(rawProg)) {
    rawProg = 'Core';
  } else if (/youth/i.test(rawProg)) {
    rawProg = 'Orator';
  }

  return {
    "Class": row["Class"] ?? '',
    "Program": rawProg,
    "Day": row["Day"] ?? '',
    "Time": row["Time"] ?? '',
    "Room": row["Room"] ?? '',
    "Branch": row["Branch"] ?? '',
    "ID": row["ID"] ?? '',
    "Name": row["Name"] ?? '',
    "Level": row["Level"] ?? '',
    "HOUSE": row["HOUSE"] ?? '',
    "House Role": row["House Role"] ?? '',
    "Trainee Homeroom": row["Trainee Homeroom"] ?? '',
    "Homeroom Trainer": row["Trainee Homeroom"] ?? '',
    "Homeroom kelas": row["Homeroom kelas"] ?? '',
    "Trainer": row["Trainer"] ?? '',
    "MEMBERSHIP": row["MEMBERSHIP"] ?? '',
    "EXPIRY DATE": row["EXPIRY DATE"] ?? '',
    "FIRST ENROLL": row["FIRST ENROLL"] ?? '',
    "Date of Birth": row["Date of Birth"] ?? '',
    "Class in School": row["Class in School"] ?? '',
    "Parents Email Account": row["Parents Email Account"] ?? '',
    "Trainee Email Account": row["Trainee Email Account"] ?? '',
    "Parent WhatsApp Number": row["Parent WhatsApp Number"] ?? '',
    "Trainee WhatsApp Number": row["Trainee WhatsApp Number"] ?? '',
    "School Name": row["School Name"] ?? '',
    "Gold Point per Term": gptVal,
    "Gold Term Q2": q2Val,
    "Gold Term Q3": q3Val,
    "Speaking Project": row["Speaking Project"] ?? row["speaking_project"] ?? '',
    "Life Project": row["Life Project"] ?? row["life_project"] ?? '',
    "Last Time Speaking Date": row["Last Time Speaking Date"] ?? row["last_time_speaking_date"] ?? '',
    "Role 2": row["Role 2"] ?? row["role_2"] ?? '',
    "Role 3": row["Role 3"] ?? row["role_3"] ?? '',
    "Role 4": row["Role 4"] ?? row["role_4"] ?? '',
    "avatar_url": row["avatar_url"] ?? row["avatar_URL"] ?? '',
    "profile_name": row["profile_name"] ?? row["profileName"] ?? '',
    "name_confirmed_at": row["name_confirmed_at"] ? new Date(row["name_confirmed_at"]).toISOString() : '',
    "display_name": String(row["profile_name"] ?? row["profileName"] ?? '').trim(),
    "name_confirmed": Boolean(String(row["profile_name"] ?? row["profileName"] ?? '').trim()),
    "updated_at": row["updated_at"] ?? '',
    // Alias kompatibilitas frontend
    gold_point_term: gptVal,
    gold_term_q2: q2Val,
    gold_term_q3: q3Val,
    speaking_project: row["Speaking Project"] ?? row["speaking_project"] ?? '',
    life_project: row["Life Project"] ?? row["life_project"] ?? '',
    last_time_speaking_date: row["Last Time Speaking Date"] ?? row["last_time_speaking_date"] ?? '',
    role_2: row["Role 2"] ?? row["role_2"] ?? '',
    role_3: row["Role 3"] ?? row["role_3"] ?? '',
    role_4: row["Role 4"] ?? row["role_4"] ?? '',
    id: row["ID"] ?? '',
    name: row["Name"] ?? '',
    class: row["Class"] ?? '',
    program: row["Program"] ?? '',
    day: row["Day"] ?? '',
    time: row["Time"] ?? '',
    room: row["Room"] ?? '',
    branch: row["Branch"] ?? '',
    level: row["Level"] ?? '',
    house: row["HOUSE"] ?? '',
    house_role: row["House Role"] ?? '',
    trainee_homeroom: row["Trainee Homeroom"] ?? '',
    homeroom_trainer: row["Trainee Homeroom"] ?? '',
    homeroom_kelas: row["Homeroom kelas"] ?? '',
    trainer: row["Trainer"] ?? '',
    membership: row["MEMBERSHIP"] ?? '',
    expiry_date: row["EXPIRY DATE"] ?? '',
    first_enroll: row["FIRST ENROLL"] ?? '',
    date_of_birth: row["Date of Birth"] ?? '',
    class_in_school: row["Class in School"] ?? '',
    parents_email_account: row["Parents Email Account"] ?? '',
    trainee_email_account: row["Trainee Email Account"] ?? '',
    parent_whatsapp_number: row["Parent WhatsApp Number"] ?? '',
    trainee_whatsapp_number: row["Trainee WhatsApp Number"] ?? '',
    school_name: row["School Name"] ?? '',
    avatar_url: row["avatar_url"] ?? row["avatar_URL"] ?? '',
    profile_name: row["profile_name"] ?? row["profileName"] ?? '',
    name_confirmed_at: row["name_confirmed_at"] ? new Date(row["name_confirmed_at"]).toISOString() : '',
    display_name: String(row["profile_name"] ?? row["profileName"] ?? '').trim(),
    name_confirmed: Boolean(String(row["profile_name"] ?? row["profileName"] ?? '').trim())
  };
}

// 1. GET / - Ambil semua data Profile Trainee (search & filter) murni dari database Neon
router.get('/', async (req, res) => {
  try {
    const { search, house, class_name, membership, branch, level, timeFilter, limit, page } = req.query;

    let query = `
      SELECT 
        "Class", "Program", "Day", "Time", "Room", "Branch", "ID", "Name", "Level", "HOUSE", "House Role",
        "Trainee Homeroom", "Homeroom kelas", "Trainer", "MEMBERSHIP", "EXPIRY DATE", "FIRST ENROLL",
        "Date of Birth", "Class in School", "Parents Email Account", "Trainee Email Account", "Parent WhatsApp Number",
        "Trainee WhatsApp Number", "School Name", "avatar_url", "Gold Point per Term", "Gold Term Q2", "Gold Term Q3",
        "Speaking Project", "Life Project", "Last Time Speaking Date", "Role 2", "Role 3", "Role 4",
        "profile_name", "name_confirmed_at"
      FROM profile_trainee
    `;
    const conditions = ["(\"ID\" IS NOT NULL AND \"ID\" != '' AND \"Name\" IS NOT NULL AND \"Name\" != '')"];
    const params = [];

    if (search) {
      params.push(`%${search.trim()}%`);
      const pIdx = `$${params.length}`;
      conditions.push(`("ID" ILIKE ${pIdx} OR "Name" ILIKE ${pIdx} OR "HOUSE" ILIKE ${pIdx} OR "Class" ILIKE ${pIdx} OR "Branch" ILIKE ${pIdx})`);
    }

    if (house) {
      params.push(house.trim());
      conditions.push(`"HOUSE" ILIKE $${params.length}`);
    }

    if (class_name) {
      params.push(class_name.trim());
      conditions.push(`"Class" ILIKE $${params.length}`);
    }

    if (membership) {
      params.push(membership.trim());
      conditions.push(`"MEMBERSHIP" ILIKE $${params.length}`);
    } else {
      conditions.push(`("MEMBERSHIP" NOT ILIKE '%Expired%' OR "MEMBERSHIP" IS NULL)`);
    }

    if (branch) {
      params.push(branch.trim());
      conditions.push(`"Branch" ILIKE $${params.length}`);
    }

    if (level) {
      params.push(level.trim());
      conditions.push(`"Level" ILIKE $${params.length}`);
    }

    if (timeFilter === 'today') {
      conditions.push(`STR_TO_DATE("FIRST ENROLL", '%d %b %Y') = CURDATE()`);
    } else if (timeFilter === 'last_week') {
      conditions.push(`STR_TO_DATE("FIRST ENROLL", '%d %b %Y') >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`);
    } else if (timeFilter === 'last_month') {
      conditions.push(`STR_TO_DATE("FIRST ENROLL", '%d %b %Y') >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`);
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(timeFilter)) {
      conditions.push(`DATE(STR_TO_DATE("FIRST ENROLL", '%d %b %Y')) = '${timeFilter}'`);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    // Prioritaskan data yang lengkap terisi (Cabang, Kelas, House, Program, WA Parent, Asal Sekolah, Tanggal Lahir) berada di paling atas
    query += `
      ORDER BY 
        (
          (CASE WHEN "Class" IS NOT NULL AND "Class" != '' AND "Class" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Program" IS NOT NULL AND "Program" != '' AND "Program" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "HOUSE" IS NOT NULL AND "HOUSE" != '' AND "HOUSE" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Branch" IS NOT NULL AND "Branch" != '' AND "Branch" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Parent WhatsApp Number" IS NOT NULL AND "Parent WhatsApp Number" != '' AND "Parent WhatsApp Number" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Parents Email Account" IS NOT NULL AND "Parents Email Account" != '' AND "Parents Email Account" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "School Name" IS NOT NULL AND "School Name" != '' AND "School Name" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Date of Birth" IS NOT NULL AND "Date of Birth" != '' AND "Date of Birth" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "Trainer" IS NOT NULL AND "Trainer" != '' AND "Trainer" != '-' THEN 1 ELSE 0 END) +
          (CASE WHEN "FIRST ENROLL" IS NOT NULL AND "FIRST ENROLL" != '' AND "FIRST ENROLL" != '-' THEN 1 ELSE 0 END)
        ) DESC,
        CAST("ID" AS UNSIGNED) ASC
    `;

    if (limit) {
      const parsedLimit = parseInt(limit, 10) || 50;
      const parsedOffset = req.query.offset !== undefined ? parseInt(req.query.offset, 10) : ((parseInt(page, 10) || 1) - 1) * parsedLimit;
      params.push(parsedLimit, parsedOffset);
      query += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }

    const countRes = await db.query(
      'SELECT COUNT(*)::int AS count FROM profile_trainee' + (conditions.length > 0 ? ' WHERE ' + conditions.join(' AND ') : ''),
      params.slice(0, conditions.length)
    );
    const totalCount = parseInt(countRes.rows[0]?.count ?? 0, 10);

    const result = await db.query(query, params);
    const formatted = result.rows.map(formatProfileRow);

    return res.status(200).json({
      success: true,
      message: 'Berhasil mengambil data Profile Trainee.',
      count: formatted.length,
      total: totalCount,
      grandTotal: totalCount,
      data: formatted
    });
  } catch (error) {
    console.error('[Profile Trainee] GET / error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil data Profile Trainee dari database.',
      error: error.message
    });
  }
});

// 2. GET /:id - Ambil detail Profile Trainee berdasarkan ID (tanpa ensure-table, exact index lookup)
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const cleanId = String(id || '').trim();
    const result = await db.query(
      `SELECT 
        "Class", "Program", "Day", "Time", "Room", "Branch", "ID", "Name", "Level", "HOUSE", "House Role",
        "Trainee Homeroom", "Homeroom kelas", "Trainer", "MEMBERSHIP", "EXPIRY DATE", "FIRST ENROLL",
        "Date of Birth", "Class in School", "Parents Email Account", "Trainee Email Account", "Parent WhatsApp Number",
        "Trainee WhatsApp Number", "School Name", "avatar_url", "Gold Point per Term", "Gold Term Q2", "Gold Term Q3",
        "Speaking Project", "Life Project", "Last Time Speaking Date", "Role 2", "Role 3", "Role 4",
        "profile_name", "name_confirmed_at"
      FROM profile_trainee 
      WHERE "ID" = $1
      LIMIT 1`,
      [cleanId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Data Profile Trainee dengan ID: "${id}" tidak ditemukan di database.`
      });
    }

    const row = result.rows[0];
    const formatted = formatProfileRow(row);
    return res.status(200).json({
      success: true,
      message: `Berhasil mengambil data Profile Trainee ID: ${id}.`,
      data: formatted,
      ...formatted
    });
  } catch (error) {
    console.error('[Profile Trainee] GET /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil detail data Profile Trainee.',
      error: error.message
    });
  }
});

// 3. POST / - Tambah / Upsert data tunggal (22 kolom murni)
router.post('/', async (req, res) => {
  try {
    await ensureProfileOnce();
    const row = req.body;

    const id = String(row['ID'] ?? row['id'] ?? '').trim();
    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Kolom "ID" wajib diisi.'
      });
    }

    const className = String(row['Class'] ?? row['class'] ?? '').trim();
    const day = String(row['Day'] ?? row['day'] ?? '').trim();
    const time = String(row['Time'] ?? row['time'] ?? '').trim();
    const room = String(row['Room'] ?? row['room'] ?? '').trim();
    const branch = String(row['Branch'] ?? row['branch'] ?? '').trim();
    const name = String(row['Name'] ?? row['name'] ?? row['Nama'] ?? row['nama'] ?? '').trim();
    const level = String(row['Level'] ?? row['level'] ?? '').trim();
    const house = String(row['HOUSE'] ?? row['House'] ?? row['house'] ?? '').trim();
    const houseRole = String(row['House Role'] ?? row['house_role'] ?? '').trim();
    const traineeHomeroom = String(row['Trainee Homeroom'] ?? row['trainee_homeroom'] ?? '').trim();
    const homeroomKelas = String(row['Homeroom kelas'] ?? row['homeroom_kelas'] ?? '').trim();
    const trainer = String(row['Trainer'] ?? row['trainer'] ?? '').trim();
    const membership = String(row['MEMBERSHIP'] ?? row['Membership'] ?? row['membership'] ?? '').trim();
    const rawExpiry = String(row['EXPIRY DATE'] ?? row['Expiry Date'] ?? row['expiry_date'] ?? '').trim();
    const expiryDate = parseExcelDate(rawExpiry);
    const firstEnroll = String(row['FIRST ENROLL'] ?? row['First Enroll'] ?? row['first_enroll'] ?? row['Start Date'] ?? '').trim();
    const dob = String(row['Date of Birth'] ?? row['Date of Birthday'] ?? row['date_of_birth'] ?? '').trim();
    const classInSchool = String(row['Class in School'] ?? row['class_in_school'] ?? row['Kelas'] ?? '').trim();
    const parentsEmail = String(row['Parents Email Account'] ?? row['Email Account Parents'] ?? row['emailParents'] ?? '').trim();
    const traineeEmail = String(row['Trainee Email Account'] ?? row['Email Account Trainee'] ?? row['emailTrainee'] ?? '').trim();
    const parentWa = String(row['Parent WhatsApp Number'] ?? row['Nomor WA Parent'] ?? row['waParent'] ?? '').trim();
    const traineeWa = String(row['Trainee WhatsApp Number'] ?? row['Nomor WA Trainee'] ?? row['waTrainee'] ?? '').trim();
    const schoolName = String(row['School Name'] ?? row['Nama Sekolah'] ?? row['schoolName'] ?? '').trim();

    const insertResult = await db.query(`
      INSERT INTO profile_trainee (
        "Class", "Day", "Time", "Room", "Branch", "ID", "Name", "Level", "HOUSE", "House Role",
        "Trainee Homeroom", "Homeroom kelas", "Trainer", "MEMBERSHIP", "EXPIRY DATE", "FIRST ENROLL",
        "Date of Birth", "Class in School", "Parents Email Account", "Trainee Email Account", "Parent WhatsApp Number",
        "Trainee WhatsApp Number", "School Name"
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22
      )
      ON CONFLICT ("ID") DO UPDATE 
      SET "Class"                   = EXCLUDED."Class",
          "Day"                     = EXCLUDED."Day",
          "Time"                    = EXCLUDED."Time",
          "Room"                    = EXCLUDED."Room",
          "Branch"                  = EXCLUDED."Branch",
          "Name"                    = EXCLUDED."Name",
          "Level"                   = EXCLUDED."Level",
          "HOUSE"                   = EXCLUDED."HOUSE",
          "House Role"              = EXCLUDED."House Role",
          "Trainee Homeroom"        = EXCLUDED."Trainee Homeroom",
          "Homeroom kelas"          = EXCLUDED."Homeroom kelas",
          "Trainer"                 = EXCLUDED."Trainer",
          "MEMBERSHIP"              = EXCLUDED."MEMBERSHIP",
          "EXPIRY DATE"             = EXCLUDED."EXPIRY DATE",
          "FIRST ENROLL"            = EXCLUDED."FIRST ENROLL",
          "Date of Birth"           = CASE WHEN EXCLUDED."Date of Birth" != '' AND EXCLUDED."Date of Birth" IS NOT NULL THEN EXCLUDED."Date of Birth" ELSE profile_trainee."Date of Birth" END,
          "Class in School"         = CASE WHEN EXCLUDED."Class in School" != '' AND EXCLUDED."Class in School" IS NOT NULL THEN EXCLUDED."Class in School" ELSE profile_trainee."Class in School" END,
          "Parents Email Account"   = CASE WHEN EXCLUDED."Parents Email Account" != '' AND EXCLUDED."Parents Email Account" IS NOT NULL THEN EXCLUDED."Parents Email Account" ELSE profile_trainee."Parents Email Account" END,
          "Trainee Email Account"   = CASE WHEN EXCLUDED."Trainee Email Account" != '' AND EXCLUDED."Trainee Email Account" IS NOT NULL THEN EXCLUDED."Trainee Email Account" ELSE profile_trainee."Trainee Email Account" END,
          "Parent WhatsApp Number"  = CASE WHEN EXCLUDED."Parent WhatsApp Number" != '' AND EXCLUDED."Parent WhatsApp Number" IS NOT NULL THEN EXCLUDED."Parent WhatsApp Number" ELSE profile_trainee."Parent WhatsApp Number" END,
          "Trainee WhatsApp Number" = CASE WHEN EXCLUDED."Trainee WhatsApp Number" != '' AND EXCLUDED."Trainee WhatsApp Number" IS NOT NULL THEN EXCLUDED."Trainee WhatsApp Number" ELSE profile_trainee."Trainee WhatsApp Number" END,
          "School Name"             = CASE WHEN EXCLUDED."School Name" != '' AND EXCLUDED."School Name" IS NOT NULL THEN EXCLUDED."School Name" ELSE profile_trainee."School Name" END
      RETURNING *;
    `, [
      className, day, time, room, branch, id, name, level, house, houseRole,
      traineeHomeroom, homeroomKelas, trainer, membership, expiryDate, firstEnroll,
      dob, classInSchool, parentsEmail, traineeEmail, parentWa, traineeWa, schoolName
    ]);

    return res.status(201).json({
      success: true,
      message: 'Data Profile Trainee berhasil disimpan/diperbarui.',
      data: formatProfileRow(insertResult.rows[0])
    });
  } catch (error) {
    console.error('[Profile Trainee] POST / error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan data Profile Trainee.',
      error: error.message
    });
  }
});

// 4. POST /push - Bulk Upsert sinkronisasi Google Sheet / n8n (22 kolom murni)
router.post('/push', async (req, res) => {
  try {
    await ensureProfileOnce();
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
      if (!id) {
        skippedCount++;
        continue;
      }

      const className = String(row['Class'] ?? row['class'] ?? '').trim();
      const day = String(row['Day'] ?? row['day'] ?? '').trim();
      const time = String(row['Time'] ?? row['time'] ?? '').trim();
      const room = String(row['Room'] ?? row['room'] ?? '').trim();
      const branch = String(row['Branch'] ?? row['branch'] ?? '').trim();
      const name = String(row['Name'] ?? row['name'] ?? row['Nama'] ?? row['nama'] ?? '').trim();
      const level = String(row['Level'] ?? row['level'] ?? '').trim();
      const house = String(row['HOUSE'] ?? row['House'] ?? row['house'] ?? '').trim();
      const houseRole = String(row['House Role'] ?? row['house_role'] ?? '').trim();
      const traineeHomeroom = String(row['Trainee Homeroom'] ?? row['trainee_homeroom'] ?? '').trim();
      const homeroomKelas = String(row['Homeroom kelas'] ?? row['homeroom_kelas'] ?? '').trim();
      const trainer = String(row['Trainer'] ?? row['trainer'] ?? '').trim();
      const membership = String(row['MEMBERSHIP'] ?? row['Membership'] ?? row['membership'] ?? '').trim();
      const rawExpiry = String(row['EXPIRY DATE'] ?? row['Expiry Date'] ?? row['expiry_date'] ?? '').trim();
      const expiryDate = parseExcelDate(rawExpiry);
      const firstEnroll = String(row['FIRST ENROLL'] ?? row['First Enroll'] ?? row['first_enroll'] ?? '').trim();
      // Nilai 7 kolom trainee dari payload SENGAJA TIDAK DIBACA di jalur ini (aturan aliran satu arah).

      // ===== ATURAN ALIRAN SATU ARAH (2026-12-02) =====
      // 7 kolom milik trainee (Date of Birth, Class in School, Parents Email Account,
      // Trainee Email Account, Parent WhatsApp Number, Trainee WhatsApp Number, School Name)
      // DILARANG ditulis oleh jalur push/bulk/sheet. Ingress satu-satunya: PUT /:id dari portal (trainee sendiri).
      // Jalur ini hanya boleh menulis kolom identitas/akademik.

      try {
        await db.query(`
          INSERT INTO profile_trainee (
            "Class", "Day", "Time", "Room", "Branch", "ID", "Name", "Level", "HOUSE", "House Role",
            "Trainee Homeroom", "Homeroom kelas", "Trainer", "MEMBERSHIP", "EXPIRY DATE", "FIRST ENROLL"
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
            $11, $12, $13, $14, $15, $16
          )
          ON CONFLICT ("ID") DO UPDATE 
          SET "Class"                   = EXCLUDED."Class",
              "Day"                     = EXCLUDED."Day",
              "Time"                    = EXCLUDED."Time",
              "Room"                    = EXCLUDED."Room",
              "Branch"                  = EXCLUDED."Branch",
              "Name"                    = EXCLUDED."Name",
              "Level"                   = EXCLUDED."Level",
              "HOUSE"                   = EXCLUDED."HOUSE",
              "House Role"              = EXCLUDED."House Role",
              "Trainee Homeroom"        = EXCLUDED."Trainee Homeroom",
              "Homeroom kelas"          = EXCLUDED."Homeroom kelas",
              "Trainer"                 = EXCLUDED."Trainer",
              "MEMBERSHIP"              = EXCLUDED."MEMBERSHIP",
              "EXPIRY DATE"             = EXCLUDED."EXPIRY DATE",
              "FIRST ENROLL"            = EXCLUDED."FIRST ENROLL";
        `, [
          className, day, time, room, branch, id, name, level, house, houseRole,
          traineeHomeroom, homeroomKelas, trainer, membership, expiryDate, firstEnroll
        ]);
        insertedCount++;
      } catch (rowErr) {
        errorCount++;
        errors.push({ index: i, id, error: rowErr.message });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Bulk push selesai. Berhasil: ${insertedCount}, Dilewati: ${skippedCount}, Gagal: ${errorCount}`,
      details: { insertedCount, skippedCount, errorCount, errors: errors.slice(0, 5) }
    });
  } catch (error) {
    console.error('[Profile Trainee] POST /push error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memproses bulk push.',
      error: error.message
    });
  }
});

// 5. PUT /:id - Update / Upsert data profil Trainee (hanya 22 kolom)
router.put('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    await ensureProfileOnce();
    const checkRes = await db.query('SELECT * FROM profile_trainee WHERE "ID" = $1', [id]);
    const existing = checkRes.rows.length > 0 ? checkRes.rows[0] : {};
    const b = req.body;

    const updatedClass = b["Class"] ?? b["class"] ?? existing["Class"] ?? '';
    const updatedDay = b["Day"] ?? b["day"] ?? existing["Day"] ?? '';
    const updatedTime = b["Time"] ?? b["time"] ?? existing["Time"] ?? '';
    const updatedRoom = b["Room"] ?? b["room"] ?? existing["Room"] ?? '';
    const updatedBranch = b["Branch"] ?? b["branch"] ?? existing["Branch"] ?? '';
    const updatedName = b["Name"] ?? b["name"] ?? b["Nama"] ?? existing["Name"] ?? '';
    const updatedLevel = b["Level"] ?? b["level"] ?? existing["Level"] ?? '';
    const updatedHouse = b["HOUSE"] ?? b["House"] ?? b["house"] ?? existing["HOUSE"] ?? '';
    const updatedHouseRole = b["House Role"] ?? b["house_role"] ?? existing["House Role"] ?? '';
    const updatedTraineeHomeroom = b["Trainee Homeroom"] ?? b["trainee_homeroom"] ?? existing["Trainee Homeroom"] ?? '';
    const updatedHomeroomKelas = b["Homeroom kelas"] ?? b["homeroom_kelas"] ?? existing["Homeroom kelas"] ?? '';
    const updatedTrainer = b["Trainer"] ?? b["trainer"] ?? existing["Trainer"] ?? '';
    const updatedMembership = b["MEMBERSHIP"] ?? b["Membership"] ?? existing["MEMBERSHIP"] ?? '';
    const updatedExpiryDate = parseExcelDate(b["EXPIRY DATE"] ?? b["Expiry Date"] ?? existing["EXPIRY DATE"] ?? '');
    const updatedFirstEnroll = b["FIRST ENROLL"] ?? b["First Enroll"] ?? existing["FIRST ENROLL"] ?? '';
    const updatedDob = b["Date of Birth"] ?? b["Date of Birthday"] ?? b["date_of_birth"] ?? b["birthDate"] ?? existing["Date of Birth"] ?? '';
    const updatedClassInSchool = b["Class in School"] ?? b["class_in_school"] ?? b["Kelas"] ?? b["kelas"] ?? b["newestGrade"] ?? existing["Class in School"] ?? '';
    const updatedParentsEmail = b["Parents Email Account"] ?? b["Email Account Parents"] ?? b["parents_email_account"] ?? b["emailParents"] ?? existing["Parents Email Account"] ?? '';
    const updatedTraineeEmail = b["Trainee Email Account"] ?? b["Email Account Trainee"] ?? b["trainee_email_account"] ?? b["emailTrainee"] ?? b["Trainee Email"] ?? existing["Trainee Email Account"] ?? '';
    const updatedParentWa = b["Parent WhatsApp Number"] ?? b["Nomor WA Parent"] ?? b["parent_whatsapp_number"] ?? b["waParent"] ?? existing["Parent WhatsApp Number"] ?? '';
    const updatedTraineeWa = b["Trainee WhatsApp Number"] ?? b["Nomor WA Trainee"] ?? b["trainee_whatsapp_number"] ?? b["waTrainee"] ?? existing["Trainee WhatsApp Number"] ?? '';
    const updatedSchoolName = b["School Name"] ?? b["Nama Sekolah"] ?? b["school_name"] ?? b["schoolName"] ?? existing["School Name"] ?? '';
    const updatedProgram = b["Program"] ?? b["program"] ?? existing["Program"] ?? '';

    // Konfirmasi tipe PROFILE-ONLY (tanpa Nama Lengkap): stempel kunci saat trainee mengirim data kolom miliknya sendiri.
    const updatedProfileName = String(b["profile_name"] ?? b["profileName"] ?? b["fullName"] ?? '').trim();
    const bodyVal = (...keys) => {
      for (const k of keys) {
        const v = b[k];
        if (v !== undefined && v !== null) return String(v).trim();
      }
      return '';
    };
    const traineeFilled = [
      bodyVal('Date of Birth', 'date_of_birth', 'birthDate'),
      bodyVal('Class in School', 'class_in_school', 'Kelas', 'kelas', 'newestGrade'),
      bodyVal('Parents Email Account', 'Email Account Parents', 'parents_email_account', 'emailParents'),
      bodyVal('Trainee Email Account', 'Email Account Trainee', 'trainee_email_account', 'emailTrainee', 'Trainee Email'),
      bodyVal('Parent WhatsApp Number', 'Nomor WA Parent', 'parent_whatsapp_number', 'waParent'),
      bodyVal('Trainee WhatsApp Number', 'Nomor WA Trainee', 'trainee_whatsapp_number', 'waTrainee'),
      bodyVal('School Name', 'Nama Sekolah', 'school_name', 'schoolName')
    ].some((v) => v !== '');
    const updatedNameConfirmedAt = traineeFilled
      ? (existing["name_confirmed_at"] || new Date())
      : (existing["name_confirmed_at"] || null);

    const updateRes = await db.query(`
      INSERT INTO profile_trainee (
        "ID", "Class", "Program", "Day", "Time", "Room", "Branch", "Name", "Level", "HOUSE", "House Role",
        "Trainee Homeroom", "Homeroom kelas", "Trainer", "MEMBERSHIP", "EXPIRY DATE", "FIRST ENROLL",
        "Date of Birth", "Class in School", "Parents Email Account", "Trainee Email Account", "Parent WhatsApp Number",
        "Trainee WhatsApp Number", "School Name", "profile_name", "name_confirmed_at"
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26
      )
      ON CONFLICT ("ID") DO UPDATE
      SET "Class"                   = EXCLUDED."Class",
          "Program"                 = CASE WHEN EXCLUDED."Program" != '' THEN EXCLUDED."Program" ELSE profile_trainee."Program" END,
          "Day"                     = EXCLUDED."Day",
          "Time"                    = EXCLUDED."Time",
          "Room"                    = EXCLUDED."Room",
          "Branch"                  = EXCLUDED."Branch",
          "Name"                    = CASE WHEN EXCLUDED."Name" != '' THEN EXCLUDED."Name" ELSE profile_trainee."Name" END,
          "Level"                   = EXCLUDED."Level",
          "HOUSE"                   = EXCLUDED."HOUSE",
          "House Role"              = EXCLUDED."House Role",
          "Trainee Homeroom"        = EXCLUDED."Trainee Homeroom",
          "Homeroom kelas"          = EXCLUDED."Homeroom kelas",
          "Trainer"                 = EXCLUDED."Trainer",
          "MEMBERSHIP"              = EXCLUDED."MEMBERSHIP",
          "EXPIRY DATE"             = EXCLUDED."EXPIRY DATE",
          "FIRST ENROLL"            = EXCLUDED."FIRST ENROLL",
          "Date of Birth"           = CASE WHEN EXCLUDED."Date of Birth" != '' AND EXCLUDED."Date of Birth" IS NOT NULL THEN EXCLUDED."Date of Birth" ELSE profile_trainee."Date of Birth" END,
          "Class in School"         = CASE WHEN EXCLUDED."Class in School" != '' AND EXCLUDED."Class in School" IS NOT NULL THEN EXCLUDED."Class in School" ELSE profile_trainee."Class in School" END,
          "Parents Email Account"   = CASE WHEN EXCLUDED."Parents Email Account" != '' AND EXCLUDED."Parents Email Account" IS NOT NULL THEN EXCLUDED."Parents Email Account" ELSE profile_trainee."Parents Email Account" END,
          "Trainee Email Account"   = CASE WHEN EXCLUDED."Trainee Email Account" != '' AND EXCLUDED."Trainee Email Account" IS NOT NULL THEN EXCLUDED."Trainee Email Account" ELSE profile_trainee."Trainee Email Account" END,
          "Parent WhatsApp Number"  = CASE WHEN EXCLUDED."Parent WhatsApp Number" != '' AND EXCLUDED."Parent WhatsApp Number" IS NOT NULL THEN EXCLUDED."Parent WhatsApp Number" ELSE profile_trainee."Parent WhatsApp Number" END,
          "Trainee WhatsApp Number" = CASE WHEN EXCLUDED."Trainee WhatsApp Number" != '' AND EXCLUDED."Trainee WhatsApp Number" IS NOT NULL THEN EXCLUDED."Trainee WhatsApp Number" ELSE profile_trainee."Trainee WhatsApp Number" END,
          "School Name"             = CASE WHEN EXCLUDED."School Name" != '' AND EXCLUDED."School Name" IS NOT NULL THEN EXCLUDED."School Name" ELSE profile_trainee."School Name" END,
          "profile_name"            = CASE WHEN EXCLUDED."profile_name" != '' AND EXCLUDED."profile_name" IS NOT NULL THEN EXCLUDED."profile_name" ELSE profile_trainee."profile_name" END,
          "name_confirmed_at"       = COALESCE(profile_trainee."name_confirmed_at", EXCLUDED."name_confirmed_at")
      RETURNING *;
    `, [
      id, updatedClass, updatedProgram, updatedDay, updatedTime, updatedRoom, updatedBranch,
      updatedName, updatedLevel, updatedHouse, updatedHouseRole,
      updatedTraineeHomeroom, updatedHomeroomKelas, updatedTrainer,
      updatedMembership, updatedExpiryDate, updatedFirstEnroll,
      updatedDob, updatedClassInSchool, updatedParentsEmail, updatedTraineeEmail,
      updatedParentWa, updatedTraineeWa, updatedSchoolName,
      updatedProfileName, updatedNameConfirmedAt
    ]);

    const finalRes = await db.query('SELECT * FROM profile_trainee WHERE "ID" = $1', [id]);
    const updatedRow = finalRes.rows[0] || updateRes.rows[0];

    return res.status(200).json({
      success: true,
      message: `Profile Trainee ID: ${id} berhasil diperbarui.`,
      data: formatProfileRow(updatedRow)
    });
  } catch (error) {
    console.error('[Profile Trainee] PUT /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui data Profile Trainee.',
      error: error.message
    });
  }
});

// 6. DELETE /:id - Hapus data Profile Trainee berdasarkan ID
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const deleteRes = await db.query(
      'DELETE FROM profile_trainee WHERE "ID" = $1 RETURNING *;',
      [id]
    );

    if (deleteRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Tidak ditemukan data Profile Trainee dengan ID: "${id}".`
      });
    }

    return res.status(200).json({
      success: true,
      message: `Data Profile Trainee ID: ${id} berhasil dihapus.`,
      deleted: formatProfileRow(deleteRes.rows[0])
    });
  } catch (error) {
    console.error('[Profile Trainee] DELETE /:id error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal menghapus data Profile Trainee.',
      error: error.message
    });
  }
});

module.exports = router;
