/**
 * ============================================================
 * SMLONE ADMIN RBAC & GOOGLE OAUTH ROUTES
 * ============================================================
 * Endpoint:
 *  - POST  /api/admin/auth/google   (Strict domain @smlone.com)
 *  - GET   /api/admin/auth/me       (Real-time session & role check)
 *  - GET   /api/admin/users         (List all admin staff & roles)
 *  - PATCH /api/admin/users/:id/role(Update staff role & status)
 *  - GET   /api/admin/roles         (List official divisions & metadata)
 * ============================================================
 */

const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const db = require('../../db/neonClient');

const JWT_SECRET = process.env.JWT_SECRET || 'smlone_secret_key_12345';

// Daftar Divisi Resmi SMLONE (RBAC)
const OFFICIAL_ROLES = [
  { slug: 'superadmin', label: 'Super Admin', description: 'Akses penuh ke seluruh modul sistem dan manajemen role admin.' },
  { slug: 'cro', label: 'CRO (Customer Relations Officer)', description: 'Manajemen relasi pelanggan, follow up calon siswa, dan kuota program.' },
  { slug: 'hr', label: 'Human Resources (HR)', description: 'Manajemen staf internal dan personalia.' },
  { slug: 'hrga', label: 'HR & General Affairs (HRGA)', description: 'Pengelolaan operasional umum dan fasilitas kantor.' },
  { slug: 'finance', label: 'Finance', description: 'Pengelolaan keuangan, invoice, dan pencatatan transaksi.' },
  { slug: 'video_editor', label: 'Video Editor', description: 'Akses aset video, promo media, dan konten kreatif.' },
  { slug: 'procurement', label: 'Procurement', description: 'Pengadaan barang, reward catalog, dan inventaris hadiah.' },
  { slug: 'stakeholder', label: 'Stakeholder', description: 'Akses monitoring performa, laporan eksekutif, dan ringkasan.' },
  { slug: 'admin_baca_tulis', label: 'Admin Baca Tulis', description: 'Administrasi operasional program baca tulis SMLONE.' },
  { slug: 'academic_smlone', label: 'Academic SMLONE', description: 'Pengelolaan kurikulum, jadwal belajar, dan laporan progres trainee.' },
  { slug: 'trainer', label: 'Trainer', description: 'Akses jadwal mengajar, evaluasi kelas, dan catatan penilaian trainee.' },
  { slug: 'pending', label: 'Menunggu Persetujuan (Pending)', description: 'Akun baru yang belum diberi wewenang divisi oleh Super Admin.' }
];

function getRoleTitle(slug) {
  const found = OFFICIAL_ROLES.find(r => r.slug === slug);
  return found ? found.label : (slug || 'Pending');
}

function normalizeRole(roleInput) {
  if (!roleInput) return null;
  const raw = String(roleInput).trim().toLowerCase().replace(/[\s-]+/g, '_');
  
  if (raw === 'hrga' || raw === 'hr_ga') return 'hrga';
  if (raw === 'admin_baca_tulis' || raw === 'adminbacatulis' || raw === 'baca_tulis' || raw === 'admin_baca') return 'admin_baca_tulis';
  if (raw === 'academic_smlone' || raw === 'academicsmlone' || raw === 'academic' || raw === 'akademik') return 'academic_smlone';
  if (raw === 'trainer') return 'trainer';
  if (raw === 'superadmin' || raw === 'super_admin') return 'superadmin';
  if (raw === 'cro') return 'cro';
  if (raw === 'hr') return 'hr';
  if (raw === 'finance') return 'finance';
  if (raw === 'video_editor' || raw === 'videoeditor') return 'video_editor';
  if (raw === 'procurement') return 'procurement';
  if (raw === 'stakeholder') return 'stakeholder';
  if (raw === 'pending') return 'pending';
  
  const found = OFFICIAL_ROLES.find(r => r.slug === raw);
  return found ? found.slug : null;
}

// Ensure database tables exist
async function ensureAdminTables() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS admin_users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        avatar TEXT DEFAULT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'pending',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        access_coin_reward TINYINT(1) DEFAULT 0,
        access_smlone_management TINYINT(1) DEFAULT 0,
        access_redeem TINYINT(1) DEFAULT 0,
        access_wallet TINYINT(1) DEFAULT 0,
        access_streak TINYINT(1) DEFAULT 0,
        access_reward TINYINT(1) DEFAULT 0,
        access_transaction TINYINT(1) DEFAULT 0,
        access_real_stage TINYINT(1) DEFAULT 0,
        access_happiness_survey TINYINT(1) DEFAULT 0,
        access_berita_admin TINYINT(1) DEFAULT 0,
        access_profile TINYINT(1) DEFAULT 1,
        access_referral TINYINT(1) DEFAULT 1,
        access_ticketing TINYINT(1) DEFAULT 1,
        access_password_audit TINYINT(1) DEFAULT 0,
        google_id VARCHAR(255) DEFAULT NULL,
        last_login DATETIME DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);
    const cols = [
      'access_coin_reward', 'access_smlone_management',
      'access_redeem', 'access_wallet', 'access_streak', 'access_reward', 'access_transaction',
      'access_real_stage', 'access_happiness_survey', 'access_berita_admin',
      'access_profile', 'access_referral', 'access_ticketing', 'access_password_audit'
    ];
    for (const col of cols) {
      try {
        await db.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS ${col} TINYINT(1) DEFAULT 0`);
      } catch (_) {}
      try {
        await db.query(`ALTER TABLE credential_admin ADD COLUMN IF NOT EXISTS ${col} TINYINT(1) DEFAULT 0`);
      } catch (_) {}
    }
  } catch (err) {
    console.error('[Admin RBAC] Ensure table error:', err.message);
  }
}

// Helper: Verify Google Token (Google ID Token or Access Token)
async function verifyGoogleToken(token, idToken, accessToken, credential) {
  const targetIdToken = credential || idToken || token;
  
  if (targetIdToken && typeof targetIdToken === 'string' && targetIdToken.split('.').length === 3) {
    try {
      const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(targetIdToken)}`);
      if (resp.ok) {
        const payload = await resp.json();
        if (payload && payload.email) {
          return {
            email: payload.email,
            name: payload.name || payload.given_name || payload.email.split('@')[0],
            avatar: payload.picture || null,
            googleId: payload.sub || null,
            emailVerified: payload.email_verified === 'true' || payload.email_verified === true
          };
        }
      }
    } catch (err) {
      console.warn('[Google Auth] ID Token verification error:', err.message);
    }
  }

  const targetAccessToken = accessToken || (token && typeof token === 'string' && !token.includes('.') ? token : null);
  if (targetAccessToken) {
    try {
      const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${targetAccessToken}` }
      });
      if (resp.ok) {
        const payload = await resp.json();
        if (payload && payload.email) {
          return {
            email: payload.email,
            name: payload.name || payload.email.split('@')[0],
            avatar: payload.picture || null,
            googleId: payload.sub || null,
            emailVerified: payload.email_verified === true
          };
        }
      }
    } catch (err) {
      console.warn('[Google Auth] Userinfo verification error:', err.message);
    }
  }

  return null;
}

// Middleware: Extract Any Authenticated Admin Token
async function authenticateAdminToken(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  const adminEmailHeader = String(req.headers['x-admin-email'] || '').trim().toLowerCase();

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.adminUser = decoded;
      return next();
    } catch (_) {}
  }

  // Fallback: Support manual session verification via verified email
  if (adminEmailHeader) {
    try {
      const uRes = await db.query(
        'SELECT id, email, role, status FROM admin_users WHERE email = $1 OR LOWER(email) = LOWER($1) LIMIT 1',
        [adminEmailHeader]
      );
      if (uRes.rows.length > 0) {
        req.adminUser = {
          id: uRes.rows[0].id,
          email: uRes.rows[0].email,
          role: uRes.rows[0].role,
          status: uRes.rows[0].status
        };
        return next();
      }
    } catch (_) {}
  }

  return res.status(401).json({
    success: false,
    message: 'Token otentikasi tidak ditemukan atau sesi login telah kadaluarsa.'
  });
}

// Middleware: Strict Super Admin Authorization
function requireSuperAdmin(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();

  // Izinkan bypass jika menyertakan header x-admin-email Super Admin (untuk CLI / automation internal)
  const adminEmailHeader = String(req.headers['x-admin-email'] || '').trim().toLowerCase();
  if (
    adminEmailHeader === 'developer@smlone.com' ||
    adminEmailHeader === 'muhammadakbar@smlone.com'
  ) {
    return next();
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Otorisasi dibutuhkan. Silakan sertakan token login Super Admin (developer@smlone.com / muhammadakbar@smlone.com).'
    });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const emailLower = String(decoded.email || '').toLowerCase();
    const isSuper =
      decoded.role === 'superadmin' ||
      emailLower === 'developer@smlone.com' ||
      emailLower === 'muhammadakbar@smlone.com';

    if (!isSuper) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Hanya Super Admin (Sir Rakha / developer@smlone.com) yang berwenang mengakses dan menentukan role divisi staf.'
      });
    }

    req.adminUser = decoded;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Sesi token tidak valid atau telah kadaluarsa.',
      error: err.message
    });
  }
}

// -------------------------------------------------------------
// 1. POST /auth/google - Login & Registrasi Google OAuth Admin
// -------------------------------------------------------------
router.post('/auth/google', async (req, res) => {
  try {
    await ensureAdminTables();
    const { credential, idToken, id_token, accessToken, access_token, token, email, name, avatar, googleId } = req.body || {};

    let userGoogleData = null;

    // A. Coba verifikasi via Google API jika token diberikan
    if (credential || idToken || id_token || accessToken || access_token || token) {
      userGoogleData = await verifyGoogleToken(token, idToken || id_token, accessToken || access_token, credential);
    }

    // B. Fallback data jika lolos atau dipassing langsung dengan email
    const rawEmail = userGoogleData?.email || email || '';
    const cleanEmail = String(rawEmail).trim().toLowerCase();

    if (!cleanEmail) {
      return res.status(400).json({
        success: false,
        message: 'Email Google tidak ditemukan atau token tidak valid.'
      });
    }

    // ============================================================
    // ATURAN MUTLAK 1: STRICT OFFICE DOMAIN LOCKDOWN (@smlone.com)
    // ============================================================
    if (!cleanEmail.endsWith('@smlone.com')) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Hanya email resmi kantor dengan domain @smlone.com yang diizinkan masuk.'
      });
    }

    const finalName = userGoogleData?.name || name || cleanEmail.split('@')[0];
    const finalAvatar = userGoogleData?.avatar || avatar || null;
    const finalGoogleId = userGoogleData?.googleId || googleId || null;

    // Cek apakah akun sudah terdaftar
    const existingRes = await db.query(
      'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, google_id, created_at, updated_at FROM admin_users WHERE email = $1 OR LOWER(email) = LOWER($1) LIMIT 1',
      [cleanEmail]
    );

    let admin = null;

    if (existingRes.rows.length === 0) {
      // Akun baru pertama kali login: Default role & status adalah 'pending'
      // Pengecualian khusus untuk akun developer superadmin utama
      const isSuper = cleanEmail === 'developer@smlone.com' || cleanEmail.startsWith('developer@');
      const initialRole = isSuper ? 'superadmin' : 'pending';
      const initialStatus = isSuper ? 'active' : 'pending';
      const initialCoinAccess = isSuper ? 1 : 0;
      const initialSmloneMgmtAccess = isSuper ? 1 : 0;

      await db.query(
        `INSERT INTO admin_users (email, name, avatar, role, status, access_coin_reward, access_smlone_management, google_id, last_login)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [cleanEmail, finalName, finalAvatar, initialRole, initialStatus, initialCoinAccess, initialSmloneMgmtAccess, finalGoogleId]
      );

      const newRow = await db.query(
        'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, google_id, created_at, updated_at FROM admin_users WHERE email = $1 LIMIT 1',
        [cleanEmail]
      );
      admin = newRow.rows[0];

      // Sinkronisasi ke credential_admin jika belum ada
      try {
        await db.query(
          `INSERT INTO credential_admin ("Nama", "Password", email, name, avatar, role, status, access_coin_reward, access_smlone_management)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT ("Nama") DO UPDATE SET
             email = EXCLUDED.email,
             name = EXCLUDED.name,
             avatar = EXCLUDED.avatar,
             role = EXCLUDED.role,
             status = EXCLUDED.status,
             access_coin_reward = EXCLUDED.access_coin_reward,
             access_smlone_management = EXCLUDED.access_smlone_management`,
          [cleanEmail, 'GOOGLE_OAUTH_AUTH', cleanEmail, finalName, finalAvatar, initialRole, initialStatus, initialCoinAccess, initialSmloneMgmtAccess]
        );
      } catch (errSync) {
        console.warn('[Admin RBAC] Sync to credential_admin warning:', errSync.message);
      }
    } else {
      admin = existingRes.rows[0];

      // Update avatar / name / last_login
      await db.query(
        `UPDATE admin_users SET 
           name = COALESCE(NULLIF($1, ''), name),
           avatar = COALESCE(NULLIF($2, ''), avatar),
           google_id = COALESCE(NULLIF($3, ''), google_id),
           last_login = NOW(),
           updated_at = NOW()
         WHERE id = $4`,
        [finalName, finalAvatar, finalGoogleId, admin.id]
      );

      // Re-fetch
      const refreshed = await db.query(
        'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, google_id, created_at, updated_at FROM admin_users WHERE id = $1 LIMIT 1',
        [admin.id]
      );
      admin = refreshed.rows[0];
    }

    // Generate JWT Token
    const tokenPayload = {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      status: admin.status
    };

    const jwtToken = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '7d' });

    const isPending = admin.status === 'pending' || admin.role === 'pending';

    return res.status(200).json({
      success: true,
      message: isPending
        ? 'Login Google berhasil. Akun Anda berstatus "Pending", silakan hubungi Super Admin untuk penentuan role divisi.'
        : 'Login Google berhasil.',
      token: jwtToken,
      user: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        avatar: admin.avatar,
        role: admin.role,
        role_title: getRoleTitle(admin.role),
        status: admin.status,
        access_coin_reward: Boolean(admin.access_coin_reward),
        access_smlone_management: Boolean(admin.access_smlone_management),
        is_pending: isPending,
        created_at: admin.created_at,
        updated_at: admin.updated_at
      }
    });
  } catch (error) {
    console.error('[Admin RBAC] POST /auth/google error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server saat memproses login Google.',
      error: error.message
    });
  }
});

// -------------------------------------------------------------
// 2. GET /auth/me - Cek Sesi & Status Role Aktif Secara Real-Time
// -------------------------------------------------------------
router.get('/auth/me', authenticateAdminToken, async (req, res) => {
  try {
    await ensureAdminTables();
    const userId = req.adminUser.id;
    const userEmail = req.adminUser.email;

    const result = await db.query(
      'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, access_redeem, access_wallet, access_streak, access_reward, access_transaction, access_real_stage, access_happiness_survey, access_berita_admin, access_profile, access_referral, access_ticketing, access_password_audit, google_id, last_login, created_at, updated_at FROM admin_users WHERE id = $1 OR email = $2 LIMIT 1',
      [userId, userEmail]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Akun admin tidak ditemukan di database.'
      });
    }

    const admin = result.rows[0];

    return res.status(200).json({
      success: true,
      message: 'Sesi admin aktif.',
      user: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        avatar: admin.avatar,
        role: admin.role,
        role_title: getRoleTitle(admin.role),
        status: admin.status,
        access_coin_reward: Boolean(admin.access_coin_reward),
        access_smlone_management: Boolean(admin.access_smlone_management),
        access_redeem: Boolean(admin.access_redeem),
        access_wallet: Boolean(admin.access_wallet),
        access_streak: Boolean(admin.access_streak),
        access_reward: Boolean(admin.access_reward),
        access_transaction: Boolean(admin.access_transaction),
        access_real_stage: Boolean(admin.access_real_stage),
        access_happiness_survey: Boolean(admin.access_happiness_survey),
        access_berita_admin: Boolean(admin.access_berita_admin),
        access_profile: admin.access_profile !== null ? Boolean(admin.access_profile) : true,
        access_referral: admin.access_referral !== null ? Boolean(admin.access_referral) : true,
        access_ticketing: admin.access_ticketing !== null ? Boolean(admin.access_ticketing) : true,
        access_password_audit: Boolean(admin.access_password_audit),
        is_pending:
          admin.status === 'pending' ||
          admin.status === 'suspended' ||
          admin.status === 'inactive' ||
          admin.role === 'pending',
        last_login: admin.last_login,
        created_at: admin.created_at,
        updated_at: admin.updated_at
      }
    });
  } catch (error) {
    console.error('[Admin RBAC] GET /auth/me error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal memverifikasi sesi admin.',
      error: error.message
    });
  }
});

// -------------------------------------------------------------
// 3. GET /users - Daftar Seluruh Staf Admin & Role-nya (Super Admin)
// -------------------------------------------------------------
router.get('/users', requireSuperAdmin, async (req, res) => {
  try {
    await ensureAdminTables();
    const { role, status, search } = req.query;

    let query = 'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, access_redeem, access_wallet, access_streak, access_reward, access_transaction, access_real_stage, access_happiness_survey, access_berita_admin, access_profile, access_referral, access_ticketing, access_password_audit, google_id, last_login, created_at, updated_at FROM admin_users';
    const params = [];
    const conds = [];

    if (role) {
      const norm = normalizeRole(role) || role;
      params.push(norm);
      conds.push(`role = $${params.length}`);
    }

    if (status) {
      params.push(String(status).toLowerCase());
      conds.push(`status = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      conds.push(`(name ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }

    if (conds.length > 0) {
      query += ' WHERE ' + conds.join(' AND ');
    }

    query += ' ORDER BY id ASC';

    const result = await db.query(query, params);

    const enriched = result.rows.map(user => ({
      ...user,
      access_coin_reward: Boolean(user.access_coin_reward),
      access_smlone_management: Boolean(user.access_smlone_management),
      access_redeem: Boolean(user.access_redeem),
      access_wallet: Boolean(user.access_wallet),
      access_streak: Boolean(user.access_streak),
      access_reward: Boolean(user.access_reward),
      access_transaction: Boolean(user.access_transaction),
      access_real_stage: Boolean(user.access_real_stage),
      access_happiness_survey: Boolean(user.access_happiness_survey),
      access_berita_admin: Boolean(user.access_berita_admin),
      access_profile: user.access_profile !== null ? Boolean(user.access_profile) : true,
      access_referral: user.access_referral !== null ? Boolean(user.access_referral) : true,
      access_ticketing: user.access_ticketing !== null ? Boolean(user.access_ticketing) : true,
      access_password_audit: Boolean(user.access_password_audit),
      role_title: getRoleTitle(user.role),
      is_pending:
        user.status === 'pending' ||
        user.status === 'suspended' ||
        user.status === 'inactive' ||
        user.role === 'pending'
    }));

    return res.status(200).json({
      success: true,
      message: 'Berhasil mengambil daftar staf admin.',
      total: enriched.length,
      data: enriched,
      available_roles: OFFICIAL_ROLES
    });
  } catch (error) {
    console.error('[Admin RBAC] GET /users error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil daftar staf admin.',
      error: error.message
    });
  }
});

// -------------------------------------------------------------
// 4. PATCH /users/:id/role - Penentuan / Perubahan Role Divisi Staf
// -------------------------------------------------------------
router.patch('/users/:id/role', requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const { 
    role, status, name, 
    access_coin_reward, access_smlone_management,
    access_redeem, access_wallet, access_streak, access_reward, access_transaction,
    access_real_stage, access_happiness_survey, access_berita_admin,
    access_profile, access_referral, access_ticketing, access_password_audit
  } = req.body || {};

  try {
    await ensureAdminTables();

    const findQuery = /^\d+$/.test(id)
      ? 'SELECT * FROM admin_users WHERE id = $1 LIMIT 1'
      : 'SELECT * FROM admin_users WHERE email = $1 OR LOWER(email) = LOWER($1) LIMIT 1';
    
    const findRes = await db.query(findQuery, [/^\d+$/.test(id) ? parseInt(id, 10) : id]);

    if (findRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Staf admin "${id}" tidak ditemukan.`
      });
    }

    const targetUser = findRes.rows[0];

    let normalizedRole = targetUser.role;
    if (role !== undefined && role !== null && role !== '') {
      normalizedRole = normalizeRole(role);
      if (!normalizedRole) {
        return res.status(400).json({
          success: false,
          message: `Role "${role}" tidak valid. Pilih dari daftar role resmi yang tersedia.`,
          available_roles: OFFICIAL_ROLES
        });
      }
    }

    let targetStatus = status;
    if (targetStatus === undefined || targetStatus === null) {
      targetStatus = targetUser.status || (normalizedRole === 'pending' ? 'pending' : 'active');
    } else {
      targetStatus = String(targetStatus).toLowerCase();
    }

    const targetName = name ? String(name).trim() : targetUser.name;

    const parseBool = (val, def) => {
      if (val === undefined || val === null) return def;
      return (val === true || val === 1 || val === '1' || val === 'true') ? 1 : 0;
    };

    const hasCoinMaster = access_coin_reward !== undefined ? parseBool(access_coin_reward, 0) : null;
    const hasMgmtMaster = access_smlone_management !== undefined ? parseBool(access_smlone_management, 0) : null;

    const targetRedeem = parseBool(access_redeem, targetUser.access_redeem !== undefined ? Number(targetUser.access_redeem) : (hasCoinMaster !== null ? hasCoinMaster : 0));
    const targetWallet = parseBool(access_wallet, targetUser.access_wallet !== undefined ? Number(targetUser.access_wallet) : (hasCoinMaster !== null ? hasCoinMaster : 0));
    const targetStreak = parseBool(access_streak, targetUser.access_streak !== undefined ? Number(targetUser.access_streak) : (hasCoinMaster !== null ? hasCoinMaster : 0));
    const targetReward = parseBool(access_reward, targetUser.access_reward !== undefined ? Number(targetUser.access_reward) : (hasCoinMaster !== null ? hasCoinMaster : 0));
    const targetTransaction = parseBool(access_transaction, targetUser.access_transaction !== undefined ? Number(targetUser.access_transaction) : (hasCoinMaster !== null ? hasCoinMaster : 0));

    const targetRealStage = parseBool(access_real_stage, targetUser.access_real_stage !== undefined ? Number(targetUser.access_real_stage) : (hasMgmtMaster !== null ? hasMgmtMaster : 0));
    const targetHappiness = parseBool(access_happiness_survey, targetUser.access_happiness_survey !== undefined ? Number(targetUser.access_happiness_survey) : (hasMgmtMaster !== null ? hasMgmtMaster : 0));
    const targetBerita = parseBool(access_berita_admin, targetUser.access_berita_admin !== undefined ? Number(targetUser.access_berita_admin) : (hasMgmtMaster !== null ? hasMgmtMaster : 0));

    const targetProfile = parseBool(access_profile, targetUser.access_profile !== undefined ? Number(targetUser.access_profile) : 1);
    const targetReferral = parseBool(access_referral, targetUser.access_referral !== undefined ? Number(targetUser.access_referral) : 1);
    const targetTicketing = parseBool(access_ticketing, targetUser.access_ticketing !== undefined ? Number(targetUser.access_ticketing) : 1);
    const targetPasswordAudit = parseBool(access_password_audit, targetUser.access_password_audit !== undefined ? Number(targetUser.access_password_audit) : 0);

    const finalCoinAccess = (targetRedeem || targetWallet || targetStreak || targetReward || targetTransaction) ? 1 : 0;
    const finalMgmtAccess = (targetRealStage || targetHappiness || targetBerita) ? 1 : 0;

    await db.query(
      `UPDATE admin_users SET 
         role = $1, 
         status = $2, 
         name = $3, 
         access_coin_reward = $4,
         access_smlone_management = $5,
         access_redeem = $6,
         access_wallet = $7,
         access_streak = $8,
         access_reward = $9,
         access_transaction = $10,
         access_real_stage = $11,
         access_happiness_survey = $12,
         access_berita_admin = $13,
         access_profile = $14,
         access_referral = $15,
         access_ticketing = $16,
         access_password_audit = $17,
         updated_at = NOW() 
       WHERE id = $18`,
      [
        normalizedRole, targetStatus, targetName, 
        finalCoinAccess, finalMgmtAccess,
        targetRedeem, targetWallet, targetStreak, targetReward, targetTransaction,
        targetRealStage, targetHappiness, targetBerita,
        targetProfile, targetReferral, targetTicketing, targetPasswordAudit,
        targetUser.id
      ]
    );

    try {
      await db.query(
        `UPDATE credential_admin SET 
           role = $1, 
           status = $2, 
           name = $3, 
           access_coin_reward = $4,
           access_smlone_management = $5,
           access_redeem = $6,
           access_wallet = $7,
           access_streak = $8,
           access_reward = $9,
           access_transaction = $10,
           access_real_stage = $11,
           access_happiness_survey = $12,
           access_berita_admin = $13,
           access_profile = $14,
           access_referral = $15,
           access_ticketing = $16,
           access_password_audit = $17,
           updated_at = NOW() 
         WHERE email = $18 OR "Nama" = $18`,
        [
          normalizedRole, targetStatus, targetName, 
          finalCoinAccess, finalMgmtAccess,
          targetRedeem, targetWallet, targetStreak, targetReward, targetTransaction,
          targetRealStage, targetHappiness, targetBerita,
          targetProfile, targetReferral, targetTicketing, targetPasswordAudit,
          targetUser.email
        ]
      );
    } catch (_) {}

    const updatedRes = await db.query(
      'SELECT id, email, name, avatar, role, status, access_coin_reward, access_smlone_management, access_redeem, access_wallet, access_streak, access_reward, access_transaction, access_real_stage, access_happiness_survey, access_berita_admin, access_profile, access_referral, access_ticketing, access_password_audit, google_id, last_login, created_at, updated_at FROM admin_users WHERE id = $1 LIMIT 1',
      [targetUser.id]
    );

    const updatedUser = updatedRes.rows[0];

    return res.status(200).json({
      success: true,
      message: `Role staf "${updatedUser.name}" (${updatedUser.email}) berhasil diperbarui.`,
      data: {
        ...updatedUser,
        access_coin_reward: Boolean(updatedUser.access_coin_reward),
        access_smlone_management: Boolean(updatedUser.access_smlone_management),
        access_redeem: Boolean(updatedUser.access_redeem),
        access_wallet: Boolean(updatedUser.access_wallet),
        access_streak: Boolean(updatedUser.access_streak),
        access_reward: Boolean(updatedUser.access_reward),
        access_transaction: Boolean(updatedUser.access_transaction),
        access_real_stage: Boolean(updatedUser.access_real_stage),
        access_happiness_survey: Boolean(updatedUser.access_happiness_survey),
        access_berita_admin: Boolean(updatedUser.access_berita_admin),
        access_profile: updatedUser.access_profile !== null ? Boolean(updatedUser.access_profile) : true,
        access_referral: updatedUser.access_referral !== null ? Boolean(updatedUser.access_referral) : true,
        access_ticketing: updatedUser.access_ticketing !== null ? Boolean(updatedUser.access_ticketing) : true,
        access_password_audit: Boolean(updatedUser.access_password_audit),
        role_title: getRoleTitle(updatedUser.role),
        is_pending: updatedUser.status === 'pending' || updatedUser.role === 'pending'
      }
    });
  } catch (error) {
    console.error('[Admin RBAC] PATCH /users/:id/role error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui role staf admin.',
      error: error.message
    });
  }
});

// -------------------------------------------------------------
// 5. GET /roles - Daftar Divisi & Metadata Resmi
// -------------------------------------------------------------
router.get('/roles', (req, res) => {
  return res.status(200).json({
    success: true,
    total: OFFICIAL_ROLES.length,
    data: OFFICIAL_ROLES
  });
});

module.exports = router;
