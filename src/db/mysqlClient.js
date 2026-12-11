const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  user: process.env.MYSQL_USER || 'smlone_dbuser',
  password: process.env.MYSQL_PASSWORD || '8636963e90ca357291edabe81f960fb5',
  database: process.env.MYSQL_DATABASE || 'smlone_portal',
  port: parseInt(process.env.MYSQL_PORT || '3306', 10),
  waitForConnections: true,
  connectionLimit: 50,
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: '+07:00'
});

/**
 * Transforms PostgreSQL query into MySQL-compatible query
 */
function convertPgToMysql(sql, params = []) {
  if (!sql) return { sql: '', params: [] };

  let convertedSql = sql;

  // 0. Handle Transaction & DDL helpers
  convertedSql = convertedSql.replace(/^\s*BEGIN\s*;?/gi, 'START TRANSACTION;');
  convertedSql = convertedSql.replace(/\bto_regclass\s*\([^\)]+\)/gi, "1");
  convertedSql = convertedSql.replace(/\bpublic\./gi, '');
  convertedSql = convertedSql.replace(/`public`\./gi, '');

  // 0a. Strip PostgreSQL DDL specifics (TIMESTAMP WITH TIME ZONE, TIMESTAMPTZ, JSONB, CREATE INDEX IF NOT EXISTS)
  convertedSql = convertedSql.replace(/TIMESTAMP\s+WITH\s+TIME\s+ZONE/gi, 'TIMESTAMP');
  convertedSql = convertedSql.replace(/\bTIMESTAMPTZ\b/gi, 'TIMESTAMP');
  convertedSql = convertedSql.replace(/\bJSONB\b/gi, 'JSON');
  convertedSql = convertedSql.replace(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS[\s\S]+?;/gi, '');

  // 0b. Convert numeric PostgreSQL typecasts (e.g. "col"::int -> CAST(`col` AS SIGNED)) & remove other casts
  convertedSql = convertedSql.replace(/["`]([^"`]+)["`]::(?:int|integer|bigint)\b/gi, 'CAST(`$1` AS SIGNED)');
  convertedSql = convertedSql.replace(/::[a-zA-Z0-9_]+/g, '');
  convertedSql = convertedSql.replace(/\bNULLS\s+(LAST|FIRST)\b/gi, '');

  // 0c. Remove RETURNING clause at end of INSERT/UPDATE/DELETE queries
  convertedSql = convertedSql.replace(/\bRETURNING\s+[\s\S]+$/gi, '');

  // 1. Convert PostgreSQL quote "Column" to MySQL backtick `Column`
  convertedSql = convertedSql.replace(/"([^"]+)"/g, '`$1`');

  // 1b. Map `ID` to `trainee_id` ONLY when prefixed by myby_coin_transactions / myby_redeem_requests or aliases (tx, r) or inside INSERT INTO those tables
  convertedSql = convertedSql.replace(/\b(tx|r|myby_coin_transactions|myby_redeem_requests)\.`ID`/gi, '$1.`trainee_id`');
  if (/INSERT\s+INTO\s+`?(myby_coin_transactions|myby_redeem_requests)`?/i.test(convertedSql)) {
    const matchVal = convertedSql.match(/ON\s+DUPLICATE|VALUES/i);
    if (matchVal) {
      const parts = convertedSql.split(matchVal[0]);
      parts[0] = parts[0].replace(/`ID`/g, '`trainee_id`');
      convertedSql = parts.join(matchVal[0]);
    }
  }

  // 2. Convert ILIKE -> LIKE
  convertedSql = convertedSql.replace(/\bILIKE\b/gi, 'LIKE');

  // 3. Convert ON CONFLICT ("ID") DO UPDATE SET ... -> ON DUPLICATE KEY UPDATE ...
  convertedSql = convertedSql.replace(/ON\s+CONFLICT\s*\([^\)]+\)\s*DO\s+UPDATE\s+SET/gi, 'ON DUPLICATE KEY UPDATE');
  convertedSql = convertedSql.replace(/ON\s+CONFLICT\s*\([^\)]+\)\s*DO\s+NOTHING/gi, 'ON DUPLICATE KEY UPDATE `ID` = `ID`');

  // 4. Convert EXCLUDED."col" -> VALUES(`col`)
  convertedSql = convertedSql.replace(/EXCLUDED\.`([^`]+)`/g, 'VALUES(`$1`)');
  convertedSql = convertedSql.replace(/EXCLUDED\."([^"]+)"/g, 'VALUES(`$1`)');

  // 5. Remove table name prefixes in ON DUPLICATE KEY UPDATE clause (e.g. myby_trainee_wallets.balance -> balance)
  if (convertedSql.includes('ON DUPLICATE KEY UPDATE')) {
    const parts = convertedSql.split('ON DUPLICATE KEY UPDATE');
    parts[1] = parts[1].replace(/`?[a-zA-Z0-9_]+`?\.\s*(`?[a-zA-Z0-9_]+`?)/g, '$1');
    convertedSql = parts.join('ON DUPLICATE KEY UPDATE');
  }

  // 5. Convert Parameterized $1, $2, $3 -> ?
  const newParams = [];
  convertedSql = convertedSql.replace(/\$([0-9]+)/g, (match, indexStr) => {
    const idx = parseInt(indexStr, 10) - 1;
    if (idx >= 0 && idx < params.length) {
      newParams.push(params[idx]);
    }
    return '?';
  });

  const finalParams = newParams.length > 0 || params.length === 0 ? newParams : params;

  return { sql: convertedSql, params: finalParams };
}

async function query(sqlText, params = []) {
  return runOn((sql, p) => pool.execute(sql, p), sqlText, params);
}

/** Eksekutor bersama untuk pool & koneksi transaksi */
async function runOn(exec, sqlText, params = []) {
  if (/^\s*DO\s+\$\$/i.test(sqlText)) {
    return { rows: [], rowCount: 0, affectedRows: 0, insertId: null };
  }
  const returning = splitReturning(sqlText);
  const baseSql = returning ? returning.base : sqlText;

  // DELETE ... RETURNING: MySQL tak bisa mengembalikan baris yang sudah dihapus,
  // jadi snapshot diambil SEBELUM eksekusi memakai klausa WHERE yang sama.
  let preReturning = null;
  if (returning && /^\s*DELETE/i.test(baseSql)) {
    try {
      preReturning = await emulateReturning(exec, baseSql, returning.cols, params, {});
    } catch {
      preReturning = null;
    }
  }

  const { sql: mysqlSql, params: mysqlParams } = convertPgToMysql(baseSql, params);
  if (!mysqlSql || !mysqlSql.trim()) {
    return { rows: [], rowCount: 0, affectedRows: 0, insertId: null };
  }
  const [rows] = await exec(mysqlSql, mysqlParams);

  let returnRows = Array.isArray(rows) ? rows : [];
  if (returning && !Array.isArray(rows)) {
    if (/^\s*DELETE/i.test(baseSql)) {
      // baris sudah terhapus -> ambil snapshot sebelum eksekusi tidak mungkin di sini,
      // jadi pemanggil memakai pre-fetch (lihat runOn)
      returnRows = preReturning || [];
    } else {
      returnRows = await emulateReturning(exec, baseSql, returning.cols, params, rows);
    }
  }

  return {
    rows: returnRows,
    rowCount: Array.isArray(rows) ? rows.length : (rows.affectedRows || 0),
    affectedRows: rows.affectedRows || 0,
    insertId: rows.insertId || null
  };
}

/**
 * MySQL tidak punya RETURNING. Kita jalankan SELECT lanjutan memakai kunci
 * yang sama dengan query aslinya supaya kode gaya Postgres tetap dapat baris asli.
 */
function splitReturning(sqlText) {
  const m = /\bRETURNING\b([\s\S]*)$/i.exec(sqlText);
  if (!m) return null;
  return { cols: m[1].trim().replace(/;\s*$/, ''), base: sqlText.slice(0, m.index) };
}

function quoteCols(cols) {
  return cols
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      if (c === '*') return '*';
      if (/^[\w]+$/.test(c)) return '`' + c + '`';
      if (/^"[^"]+"$/.test(c)) return '`' + c.slice(1, -1) + '`';
      return c;
    })
    .join(', ');
}

/* Ambil nilai parameter yang dipakai untuk kolom kunci (mis. ID) pada VALUES */
function valueForColumn(insertSql, column, params) {
  const colsMatch = /INSERT\s+INTO\s+[^\s(]+\s*\(([^)]*)\)/i.exec(insertSql);
  if (!colsMatch) return undefined;
  const cols = colsMatch[1].split(',').map((c) => c.trim().replace(/["`]/g, ''));
  const idx = cols.findIndex((c) => c.toLowerCase() === column.toLowerCase());
  if (idx < 0) return undefined;
  const valuesMatch = /VALUES\s*\(([\s\S]*?)\)\s*(?:ON\s+CONFLICT|ON\s+DUPLICATE|$)/i.exec(insertSql);
  if (!valuesMatch) return undefined;
  const groups = valuesMatch[1].split(/\),\s*\(/);
  const first = groups[0].split(',').map((v) => v.trim());
  const token = first[idx];
  if (!token) return undefined;
  const ph = /^\$([0-9]+)$/.exec(token);
  if (ph) return params[parseInt(ph[1], 10) - 1];
  if (/^'[\s\S]*'$/.test(token)) return token.slice(1, -1);
  return token;
}

async function emulateReturning(exec, baseSql, cols, params, result) {
  const tableMatch = /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+["`]?([\w.]+)["`]?/i.exec(baseSql);
  if (!tableMatch) return [];
  const table = tableMatch[1].replace(/^public\./i, '');
  const selectCols = quoteCols(cols);
  const run = async (whereSql, whereParams, limit) => {
    const sql = `SELECT ${selectCols} FROM \`${table}\` WHERE ${whereSql}` + (limit ? ' LIMIT 1' : '');
    const out = await exec(sql, whereParams);
    return out[0];
  };

  if (/^\s*(UPDATE|DELETE)/i.test(baseSql)) {
    const whereMatch = /\bWHERE\b([\s\S]*)$/i.exec(baseSql);
    if (!whereMatch) return [];
    const w = convertPgToMysql(whereMatch[1], params);
    return run(w.sql, w.params, true);
  }

  // INSERT ... ON CONFLICT ("ID") -> pakai nilai kolom konflik
  const conflict = /ON\s+CONFLICT\s*\(\s*([^)]+)\)/i.exec(baseSql);
  if (conflict) {
    const keyCol = conflict[1].split(',')[0].trim().replace(/["`]/g, '');
    const keyVal = valueForColumn(baseSql, keyCol, params);
    if (keyVal !== undefined) return run('`' + keyCol + '` = ?', [keyVal], true);
  }
  if (result.insertId) {
    const pk = await getPrimaryKey(table);
    if (pk) return run('`' + pk + '` = ?', [result.insertId], true);
  }
  return [];
}

const pkCache = new Map();
async function getPrimaryKey(table) {
  if (pkCache.has(table)) return pkCache.get(table);
  const rows = await pool.execute(
    "SELECT COLUMN_NAME c FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION LIMIT 1",
    [table]
  );
  const pk = rows[0] && rows[0][0] ? rows[0][0].c : null;
  pkCache.set(table, pk);
  return pk;
}

async function connect() {
  const connection = await pool.getConnection();
  return {
    query: async (sqlText, params = []) => runOn((sql, p) => connection.execute(sql, p), sqlText, params),
    release: () => connection.release()
  };
}

pool.query('SELECT 1')
  .then(() => console.log('⚡ [MySQLClient] Connection pool ready & pre-warmed on Hostinger MySQL.'))
  .catch((err) => console.warn('⚠️ [MySQLClient] Prewarm ping failed:', err.message));

module.exports = {
  query,
  // spread pool tidak membawa method prototype (query/execute/getConnection),
  // jadi dibungkus eksplisit agar kode yang memakai db.pool.query tetap jalan
  pool: {
    query: (sql, params) => pool.query(sql, params),
    execute: (sql, params) => pool.execute(sql, params),
    getConnection: () => pool.getConnection(),
    end: () => pool.end(),
    connect,
    raw: pool
  },
  convertPgToMysql
};
