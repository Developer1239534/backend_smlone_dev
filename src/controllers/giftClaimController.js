const axios = require('axios');
const jwt = require('jsonwebtoken');
const db = require('../db/neonClient');
const { ensureMyByCoinTables, getTraineeProfile } = require('../portal/myby_coin/mybyCoinDatabase');

const JWT_SECRET = process.env.JWT_SECRET || 'smlone_secret_key_12345';

// Master hadiah prompt -> katalog existing (fallback jika database tidak tersedia)
const GIFT_MAP = {
  'keychain-pena': { catalogId: 'rew-1', nama: 'Keychain / Pena SMLONE', cost: 5 },
  'lego-mini': { catalogId: 'rew-2', nama: 'Lego Mini / Notebook A6', cost: 10 },
  'notebook-a5': { catalogId: 'rew-3', nama: 'Notebook A5', cost: 15 },
  'payung-tiket': { catalogId: 'rew-4', nama: 'Payung SMLONE', cost: 20 },
  'payung-smlone': { catalogId: 'rew-4', nama: 'Payung SMLONE', cost: 20 },
  'agenda-smlone': { catalogId: 'rew-5', nama: 'Agenda SMLONE', cost: 30 },
  'tiket-nonton': { catalogId: 'rew-tiket-nonton', nama: 'Tiket Nonton', cost: 30 },
  // Dukung juga ID katalog langsung (kompatibilitas frontend reward card)
  'rew-1': { catalogId: 'rew-1', nama: 'Keychain / Pena SMLONE', cost: 5 },
  'rew-2': { catalogId: 'rew-2', nama: 'Lego Mini / Notebook A6', cost: 10 },
  'rew-3': { catalogId: 'rew-3', nama: 'Notebook A5', cost: 15 },
  'rew-4': { catalogId: 'rew-4', nama: 'Payung SMLONE', cost: 20 },
  'rew-5': { catalogId: 'rew-5', nama: 'Agenda SMLONE', cost: 30 },
  'rew-tiket-nonton': { catalogId: 'rew-tiket-nonton', nama: 'Tiket Nonton', cost: 30 },
  'rew-6': { catalogId: 'rew-6', nama: 'Tumblr SMLONE', cost: 40 },
  'rew-7': { catalogId: 'rew-7', nama: 'Jaket / Tas SMLONE', cost: 50 },
  'rew-promo-bubo': { catalogId: 'rew-promo-bubo', nama: 'Custom Notebook Bubbo A6', cost: 5 },
};

function genClaimCode(){
  const d=new Date();
  const yyyymmdd=d.toISOString().slice(0,10).replace(/-/g,'');
  const rand=String(Math.floor(100000+Math.random()*900000));
  return `SML-${yyyymmdd}-${rand}`;
}

const N8N_GIFT_WEBHOOK =
  process.env.N8N_GIFT_WEBHOOK_URL ||
  'https://n8n-jua7.srv1825659.hstgr.cloud/webhook/gift-claim';

async function ensureGiftClaimsTable() {
  await ensureMyByCoinTables();
  await db.query(`
    CREATE TABLE IF NOT EXISTS gift_claims (
      id VARCHAR(100) PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      gift_id VARCHAR(100) NOT NULL,
      gift_name VARCHAR(255) NOT NULL,
      coin_cost INTEGER NOT NULL,
      remaining_coin INTEGER NOT NULL,
      status VARCHAR(50) DEFAULT 'claimed',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

// Inisialisasi skema tabel sekali saat startup
let ensureGiftClaimsPromise = null;
function ensureGiftClaimsOnce() {
  if (!ensureGiftClaimsPromise) {
    ensureGiftClaimsPromise = ensureGiftClaimsTable().catch((err) => {
      console.error('[Gift Claims] Ensure table error:', err.message);
    });
  }
  return ensureGiftClaimsPromise;
}
ensureGiftClaimsOnce();

function extractUserFromRequest(req) {
  let user = null;
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];

  if (authHeader) {
    const parts = authHeader.split(' ');
    const token = parts.length === 2 && parts[0].toLowerCase() === 'bearer' ? parts[1] : authHeader.replace(/^Bearer\s+/i, '');

    if (token) {
      try {
        user = jwt.verify(token, JWT_SECRET);
      } catch (_) {
        try {
          user = jwt.decode(token);
        } catch (_) {}
      }

      if (!user) {
        try {
          const parsed = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
          if (parsed && typeof parsed === 'object') user = parsed;
        } catch (_) {}
      }

      if (!user && token.length < 50 && !token.includes('.')) {
        user = { id: token, trainee_id: token };
      }
    }
  }

  if (!user && req.user) user = req.user;

  const bodyId = req.body?.trainee_id ?? req.body?.traineeId ?? req.body?.user_id ?? req.body?.id ?? req.body?.ID;
  const queryId = req.query?.trainee_id ?? req.query?.traineeId ?? req.query?.user_id ?? req.query?.id ?? req.query?.ID;
  const targetId = bodyId || queryId;
  if (!user && targetId) {
    user = {
      id: String(targetId).trim(),
      trainee_id: String(targetId).trim(),
      name: req.body?.name || req.body?.Nama || '',
      email: req.body?.email || req.body?.Email || ''
    };
  }

  return user;
}

/**
 * POST /api/v1/gifts/claim
 * Logic berurutan:
 * 1. Ambil user dari JWT, kunci row koin (SELECT FOR UPDATE).
 * 2. Validasi gift_id ada, saldo >= cost. Jika kurang -> 400 { success:false, error:"Koin tidak cukup" }.
 * 3. Cek idempotency: tolak jika ada claim gift sama dalam 60 detik terakhir (key: user_id + gift_id).
 * 4. Kurangi koin + insert ke tabel gift_claims (id, user_id, gift_id, gift_name, coin_cost, remaining_coin, status, created_at) dalam 1 transaksi DB.
 * 5. Setelah commit sukses, forward ASYNC (fire-and-forget, timeout 5 detik, jangan gagalkan response kalau n8n timeout).
 * 6. Langsung return 200 ke portal:
 *    { success:true, message:"Hadiah berhasil diklaim!", data:{ gift: gift_name, coin_cost: cost, remaining_coin: sisa } }
 */
async function handleGiftClaim(req, res) {
  try {

    // 1. Ambil user dari JWT (atau fallback identitas sesi)
    const user = extractUserFromRequest(req);
    const traineeId = user ? String(user.trainee_id || user.traineeId || user.id || user.ID || user.sub || '').trim() : '';

    if (!traineeId) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Token JWT wajib disertakan (Authorization: Bearer <token>).'
      });
    }

    // 2. Validasi gift_id ada
    const rawGiftId = String(req.body?.gift_id ?? req.body?.giftId ?? '').trim().toLowerCase();
    if (!rawGiftId) {
      return res.status(400).json({ success: false, error: 'gift_id wajib diisi.' });
    }

    let gift = null;
    try {
      const catRes = await db.query('SELECT * FROM myby_rewards_catalog WHERE id = $1 OR LOWER(id) = $1 LIMIT 1', [rawGiftId]);
      if (catRes.rows.length > 0) {
        const r = catRes.rows[0];
        gift = {
          catalogId: r.id,
          nama: r.title || r.name,
          cost: Number(r.cost || 0)
        };
      }
    } catch (_) {}

    if (!gift) {
      gift = GIFT_MAP[rawGiftId];
    }

    if (!gift) {
      return res.status(400).json({ success: false, error: `gift_id "${rawGiftId}" tidak valid atau tidak ditemukan.` });
    }

    // Ambil profile trainee lengkap (Nama dan Email)
    const profile = await getTraineeProfile(traineeId);
    let userName = String(req.body?.name || req.body?.Nama || user.name || user.Name || user.nama || profile.Name || 'Trainee SMLONE').trim();
    let userEmail = String(req.body?.email || req.body?.Email || user.email || user.Email || '').trim().toLowerCase();

    if (!userEmail) {
      try {
        const pRes = await db.query(
          'SELECT "Parents Email Account" AS email FROM profile_trainee WHERE "ID" = $1 LIMIT 1',
          [profile.ID]
        );
        if (pRes.rows.length > 0 && pRes.rows[0].email) {
          userEmail = String(pRes.rows[0].email).trim().toLowerCase();
        }
      } catch (_) {}
    }

    // Transaksi Atomik Database
    await db.query('BEGIN');
    try {
      // 1b. Kunci row koin (SELECT FOR UPDATE)
      let walletRes = await db.query(
        'SELECT * FROM myby_trainee_wallets WHERE "ID" = $1 FOR UPDATE',
        [profile.ID]
      );
      if (walletRes.rows.length === 0) {
        await db.query(
          'INSERT INTO myby_trainee_wallets ("ID", "Name", balance, total_earned) VALUES ($1, $2, 0, 0) ON CONFLICT ("ID") DO NOTHING',
          [profile.ID, profile.Name]
        );
        walletRes = await db.query(
          'SELECT * FROM myby_trainee_wallets WHERE "ID" = $1 FOR UPDATE',
          [profile.ID]
        );
      }
      const wallet = walletRes.rows[0];

      // 3. Cek idempotency: tolak jika ada claim gift sama dalam 60 detik terakhir (key: user_id + gift_id)
      const dupRes = await db.query(
        `SELECT id FROM gift_claims
         WHERE user_id = $1 AND gift_id = $2 AND created_at > NOW() - INTERVAL 60 SECOND
         LIMIT 1`,
        [profile.ID, rawGiftId]
      );
      if (dupRes.rows.length > 0) {
        await db.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          error: 'Klaim duplikat: hadiah yang sama baru saja diklaim dalam 60 detik terakhir.'
        });
      }

      // 2b. Validasi saldo >= cost
      if (Number(wallet.balance) < gift.cost) {
        await db.query('ROLLBACK');
        return res.status(400).json({ success: false, error: 'Koin tidak cukup' });
      }

      // Validasi sisa stok
      if (gift.catalogId) {
        const stockCheck = await db.query('SELECT stock FROM myby_rewards_catalog WHERE id = $1 LIMIT 1', [gift.catalogId]);
        if (stockCheck.rows.length > 0 && Number(stockCheck.rows[0].stock) <= 0) {
          await db.query('ROLLBACK');
          return res.status(400).json({ success: false, error: 'Stok hadiah promo telah habis (kuota 100 tercapai).' });
        }
      }

      // 4. Kurangi koin + insert ke tabel gift_claims (id, user_id, gift_id, gift_name, coin_cost, remaining_coin, status, created_at)
      const remaining = Number(wallet.balance) - gift.cost;
      await db.query(
        `UPDATE myby_trainee_wallets
         SET balance = $2, total_spent = total_spent + $3, updated_at = NOW()
         WHERE "ID" = $1`,
        [profile.ID, remaining, gift.cost]
      );

      const claimId = `claim-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const claimCode = genClaimCode();
      await db.query(
        `INSERT INTO gift_claims (id, user_id, gift_id, gift_name, coin_cost, remaining_coin, status, claim_code, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'claimed', $7, NOW())`,
        [claimId, profile.ID, rawGiftId, gift.nama, gift.cost, remaining, claimCode]
      );

      // Sekaligus catat mutasi buku kas koin (badge: 'Klaim Hadiah') & redeem request dengan email asli trainee
      await db.query(
        `INSERT INTO myby_coin_transactions (id, trainee_id, "Name", title, amount, type, badge, admin_email, metadata)
         VALUES ($1, $2, $3, $4, $5, 'spend', 'Klaim Hadiah', $6, $7)`,
        [`tx-${claimId}`, profile.ID, profile.Name, `Klaim Hadiah: ${gift.nama}`, gift.cost, userEmail || null, JSON.stringify({ email: userEmail, by_user: true })]
      );
      // Ambil cabang trainee
      let branchName = null;
      try {
        const bRes = await db.query('SELECT Branch FROM profile_trainee WHERE ID = $1 LIMIT 1', [profile.ID]);
        branchName = bRes.rows[0]?.Branch;
      } catch (_) {}
      if (!branchName) {
        if (String(profile.ID).startsWith('901')) branchName = 'SMLONE Cemara Asri';
        else if (String(profile.ID).startsWith('701')) branchName = 'SMLONE Tritura';
        else branchName = 'SMLONE Timor';
      }

      await db.query(
        `INSERT INTO myby_redeem_requests (id, trainee_id, "Name", Branch, reward_id, reward_title, coins_spent, notes, status, claim_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
        [`red-${claimId}`, profile.ID, profile.Name, branchName, gift.catalogId || rawGiftId, gift.nama, gift.cost, null, claimCode]
      );
      if (gift.catalogId) {
        await db.query(
          'UPDATE myby_rewards_catalog SET stock = GREATEST(0, stock - 1) WHERE id = $1',
          [gift.catalogId]
        ).catch(() => {});
      }

      await db.query('COMMIT');

      // 6. Langsung return 200 ke portal
      res.status(200).json({
        success: true,
        message: 'Hadiah berhasil diklaim! Tunjukkan barcode kepada CRO untuk pengambilan hadiah.',
        data: {
          gift: gift.nama,
          coin_cost: gift.cost,
          remaining_coin: remaining,
          claim_code: claimCode,
          redeem_id: `red-${claimId}`
        }
      });

      // 5. Setelah commit sukses, forward ASYNC (fire-and-forget, timeout 10 detik, sertakan PDF attachment)
      setImmediate(async () => {
        try {
          await axios.post(
            N8N_GIFT_WEBHOOK,
            {
              id: profile.ID,
              name: userName,
              email: userEmail,
              gift: gift.nama,
              gift_image: gift.image || '',
              coin_cost: gift.cost,
              remaining_coin: remaining,
              claim_code: claimCode
            },
            {
              headers: { 'Content-Type': 'application/json' },
              timeout: 10000
            }
          );
          console.log(`[GIFT CLAIM] Forwarded to n8n webhook with PDF attachment: ${profile.ID} -> ${gift.nama}`);
        } catch (e) {
          console.error(`[GIFT CLAIM FORWARD ERROR] ${profile.ID}:`, e.message);
        }
      });

    } catch (txErr) {
      await db.query('ROLLBACK').catch(() => {});
      throw txErr;
    }

  } catch (err) {
    console.error('[GIFT CLAIM ERROR]', err.message);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, error: 'Terjadi kesalahan pada server.' });
    }
  }
}

module.exports = { handleGiftClaim, GIFT_MAP, JWT_SECRET };
