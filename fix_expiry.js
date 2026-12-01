const db = require('./src/db/neonClient');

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

async function run() {
  try {
    const res = await db.query('SELECT "ID", "EXPIRY DATE" FROM profile_trainee');
    const rows = res.rows || [];
    console.log(`Found ${rows.length} records in profile_trainee.`);
    let updatedCount = 0;
    for (const r of rows) {
      const id = r.ID || r.id;
      const expiry = r['EXPIRY DATE'] || r.expiry_date || '';
      const formatted = parseExcelDate(expiry);
      if (formatted !== expiry) {
        await db.query('UPDATE profile_trainee SET "EXPIRY DATE" = ? WHERE "ID" = ?', [formatted, id]);
        console.log(`Updated ID ${id}: ${expiry} -> ${formatted}`);
        updatedCount++;
      }
    }
    console.log(`Successfully fixed ${updatedCount} expiry dates in database.`);
    process.exit(0);
  } catch (err) {
    console.error('Error fixing expiry dates:', err);
    process.exit(1);
  }
}

run();
