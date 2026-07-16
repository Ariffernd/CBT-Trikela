const fs = require('fs/promises');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

function databaseName() {
  const name = process.env.DB_NAME || 'soal_test_karyawan';
  if (!/^[a-zA-Z0-9_]+$/.test(name)) {
    throw new Error('DB_NAME hanya boleh berisi huruf, angka, dan underscore.');
  }
  return name;
}

async function runSqlFile(connection, fileName) {
  const filePath = path.join(__dirname, '..', 'database', fileName);
  const sql = await fs.readFile(filePath, 'utf8');
  if (sql.trim()) {
    await connection.query(sql);
  }
}

async function ensureColumn(connection, tableName, columnName, definition) {
  const dbName = databaseName();
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS total
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, tableName, columnName]
  );

  if (Number(rows[0].total) === 0) {
    await connection.query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${definition}`);
  }
}

async function runMigrations(connection) {
  await ensureColumn(connection, 'tests', 'access_code', 'access_code CHAR(6) NULL AFTER duration_minutes');
  await ensureColumn(connection, 'tests', 'access_code_refreshed_at', 'access_code_refreshed_at TIMESTAMP NULL AFTER access_code');
  await ensureColumn(connection, 'attempts', 'candidate_phone', 'candidate_phone VARCHAR(60) NULL AFTER position_name');
  await ensureColumn(connection, 'answers', 'correction_note', 'correction_note TEXT NULL AFTER score');
  await ensureColumn(connection, 'answers', 'reviewed_at', 'reviewed_at TIMESTAMP NULL AFTER correction_note');
}

async function main() {
  const dbName = databaseName();
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
    charset: 'utf8mb4'
  });

  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.changeUser({ database: dbName });
    await runSqlFile(connection, 'schema.sql');
    await runMigrations(connection);
    await runSqlFile(connection, 'seed.sql');
    console.log(`Database ${dbName} siap dengan data contoh dari Excel.`);
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
