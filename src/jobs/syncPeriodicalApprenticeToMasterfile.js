/**
 * SMLONE - Publish Periodical Report data (Apprentice only) into Masterfile Portal tab `PERIODICAL APPRENCTICE`
 * Source: MySQL `student_level6_reports` (+ `profile_trainee` for trainee name/program/status)
 * Filter (instruksi Bos Rakha): hanya anak Apprentice yang AKTIF
 *   (profile_trainee.Program = 'Apprentice' DAN MEMBERSHIP = 'Active'),
 * dan dedup per periodical: 1 baris per (student_id, report_type, report_title, report_link).
 * Target: Masterfile Portal Google Sheet (14XLu5-7umfsyVXy9bvIjdumBeOGF57wvxxxd5ZsS0jU), tab 'PERIODICAL APPRENCTICE'
 * (ejaan tab mengikuti sheet apa adanya: APPRENCTICE).
 *
 * Direction: DB -> Sheet ONLY (publication). Never reads the tab back into the DB,
 * so it cannot overwrite trainee-entered columns.
 *
 * Layout (baris 1 banner, baris 2 header, data mulai baris 3 — sama seperti tab PERIODICAL ORATOR/CORE):
 *   A ID | B Name | C Student ID | D Report Title | E Report Type | F Report Link | G Created At | H Updated At
 *
 * Flags:
 *   --dry-run   (default saat tidak ada flag): hitung baris, tidak menulis apa pun.
 *   --apply     : kosongkan isi tab khusus ini, tulis semua baris, lalu verifikasi baca-balik.
 */

const { google } = require('googleapis');
const mysql = require('/root/backend_smlone_dev/src/db/mysqlClient');

const MASTERFILE_SPREADSHEET_ID = '14XLu5-7umfsyVXy9bvIjdumBeOGF57wvxxxd5ZsS0jU';
const TAB = 'PERIODICAL APPRENCTICE';
const HEADER = ['ID', 'Name', 'Student ID', 'Report Title', 'Report Type', 'Report Link', 'Created At', 'Updated At'];
const BANNER = 'DIPUBLIKASIKAN OTOMATIS DARI SISTEM PORTAL (tabel student_level6_reports) — KHUSUS APPRENTICE ACTIVE — JANGAN EDIT MANUAL. Data diperbarui harian via job sync.';
const APPLY = process.argv.includes('--apply');

function fmtDate(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return String(v);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC`;
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`=== ${APPLY ? 'APPLY' : 'DRY-RUN'}: publish Periodical Report Apprentice -> Masterfile Portal tab "${TAB}" ===`);

  const auth = new google.auth.GoogleAuth({
    keyFile: '/root/service_account_n8n.json',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const sheets = google.sheets({ version: 'v4', auth });

  // 1) Baca tab saat ini (hanya untuk laporan & dedup guard)
  const curRes = await sheets.spreadsheets.values.get({
    spreadsheetId: MASTERFILE_SPREADSHEET_ID,
    range: `'${TAB}'!A1:H`,
  });
  const cur = curRes.data.values || [];
  const curDataRows = cur.length > 2 ? cur.slice(2).filter((r) => String(r[0] || '').trim() !== '') : [];
  console.log(`Tab "${TAB}" saat ini: ${cur.length} baris terisi (${curDataRows.length} baris data).`);
  if (cur.length > 3) {
    console.log('  Contoh baris terakhir saat ini:', JSON.stringify(cur[cur.length - 1]).slice(0, 160));
  }
  // Guard dedup terhadap isi tab saat ini: kunci = Student ID | Type | Title | Link.
  const keyOf = (cells) => [cells[2], cells[4], cells[3], cells[5]].map((v) => String(v ?? '').trim()).join('|');
  const existingKeys = new Set(curDataRows.map(keyOf));

  // 2) Ambil data live dari DB — hanya Apprentice Active, 1 baris per periodical (dedup)
  const q = await mysql.query(`
    SELECT r.id, r.student_id, r.report_title, r.report_type, r.report_link,
           NULLIF(TRIM(pt.Name), '') AS student_name,
           r.created_at, r.updated_at
    FROM student_level6_reports r
    JOIN profile_trainee pt ON pt.ID = r.student_id
         AND TRIM(pt.MEMBERSHIP) = 'Active'
         AND TRIM(pt.Program) = 'Apprentice'
    JOIN (SELECT MIN(id) AS keep_id FROM student_level6_reports
          GROUP BY student_id, TRIM(COALESCE(report_type, '')), TRIM(report_title), TRIM(report_link)) k
      ON k.keep_id = r.id
    ORDER BY r.student_id ASC, r.report_type ASC, r.id ASC
  `);
  const rows = q.rows || q;
  console.log(`Baris dari DB setelah filter Apprentice Active + dedup: ${rows.length}`);

  const values = rows.map((r) => [
    String(r.id),
    String(r.student_name || ''),
    String(r.student_id),
    String(r.report_title || ''),
    String(r.report_type || ''),
    String(r.report_link || ''),
    fmtDate(r.created_at),
    fmtDate(r.updated_at),
  ]);

  // Dedup intra-set (cadangan terhadap isi tab): kunci sama = 1 baris.
  const seen = new Set();
  const deduped = values.filter((v) => {
    const k = keyOf(v);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const dropped = values.length - deduped.length;
  if (dropped > 0) console.log(`Dedup: ${dropped} baris double dibuang.`);

  // Guard: tidak boleh menulis 0 baris saat DB punya data (cegah tab jadi kosong tak sengaja)
  if (deduped.length === 0) {
    console.error('ABORT: query DB mengembalikan 0 baris — tidak menulis apa pun.');
    process.exit(1);
  }

  if (!APPLY) {
    console.log('DRY-RUN selesai — tidak ada penulisan. Tambahkan --apply untuk menulis.');
    console.log('Contoh baris pertama yang akan ditulis:', JSON.stringify(deduped[0]).slice(0, 220));
    console.log('Contoh baris terakhir yang akan ditulis:', JSON.stringify(deduped[deduped.length - 1]).slice(0, 220));
    const overlap = deduped.filter((v) => existingKeys.has(keyOf(v))).length;
    console.log(`Kunci yang sudah ada di tab saat ini (tidak akan diduplikasi): ${overlap}`);
    process.exit(0);
  }

  // 3) Perluas grid tab bila perlu (tab saat ini 1000 baris; data bisa > 10k)
  const needRows = deduped.length + 2;
  const meta = await sheets.spreadsheets.get({ spreadsheetId: MASTERFILE_SPREADSHEET_ID });
  const sheetProps = (meta.data.sheets || []).map((s) => s.properties).find((p) => p.title === TAB);
  if (!sheetProps) {
    console.error(`ABORT: tab "${TAB}" tidak ditemukan di Masterfile Portal.`);
    process.exit(1);
  }
  const gid = sheetProps.sheetId;
  const curRowCount = (sheetProps.gridProperties && sheetProps.gridProperties.rowCount) || 0;
  if (needRows > curRowCount) {
    console.log(`Memperluas grid tab dari ${curRowCount} -> ${needRows} baris...`);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: MASTERFILE_SPREADSHEET_ID,
      requestBody: {
        requests: [{
          appendDimension: {
            sheetId: gid,
            dimension: 'ROWS',
            length: needRows - curRowCount,
          },
        }],
      },
    });
  }

  // 3b) Kosongkan isi lama tab khusus ini (termasuk sisa #REF! / baris basi),
  //     supaya tidak ada baris non-Active/non-Apprentice yang tertinggal di ekor.
  const gridNow = Math.max(curRowCount, needRows);
  await sheets.spreadsheets.values.clear({
    spreadsheetId: MASTERFILE_SPREADSHEET_ID,
    range: `'${TAB}'!A1:H${gridNow}`,
  });
  console.log(`  isi lama tab dibersihkan (A1:H${gridNow}).`);

  // 4) Tulis banner + header + data (chunk 1000 baris)
  const all = [[BANNER], HEADER, ...deduped];
  const CHUNK = 1000;
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    const startRow = i + 1;
    const endRow = i + slice.length;
    await sheets.spreadsheets.values.update({
      spreadsheetId: MASTERFILE_SPREADSHEET_ID,
      range: `'${TAB}'!A${startRow}:H${endRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: slice },
    });
    console.log(`  tertulis baris ${startRow}-${endRow}`);
  }

  // 5) Verifikasi baca-balik: hitung baris data + cek baris pertama & terakhir
  const verifyRes = await sheets.spreadsheets.values.get({
    spreadsheetId: MASTERFILE_SPREADSHEET_ID,
    range: `'${TAB}'!A1:H${deduped.length + 2}`,
  });
  const verify = verifyRes.data.values || [];
  const verifyData = verify.length > 2 ? verify.slice(2) : [];
  console.log(`VERIFIKASI: baris data terbaca = ${verifyData.length} (target ${deduped.length})`);
  const first = verify[2] || [];
  const last = verify[verify.length - 1] || [];
  console.log('  Baris data pertama:', JSON.stringify(first).slice(0, 200));
  console.log('  Baris data terakhir:', JSON.stringify(last).slice(0, 200));
  const ok = verifyData.length === deduped.length
    && String(first[0]) === deduped[0][0]
    && String(last[0]) === deduped[deduped.length - 1][0];
  console.log(ok ? 'VERIFIKASI OK ✅' : `VERIFIKASI GAGAL ❌ — cek tab ${TAB} di Masterfile Portal.`);
  console.log(`Selesai pada ${startedAt} -> ${new Date().toISOString()}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
