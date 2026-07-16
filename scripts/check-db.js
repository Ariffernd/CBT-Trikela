const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

function readConfig() {
  return {
    host: process.env.DB_HOST || '',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || ''
  };
}

function required(name) {
  if (!String(process.env[name] || '').trim()) {
    throw new Error(`${name} belum diisi.`);
  }
}

async function main() {
  ['DB_HOST', 'DB_USER', 'DB_NAME'].forEach(required);
  const config = readConfig();

  console.log(`NODE_ENV=${process.env.NODE_ENV || '(kosong)'}`);
  console.log(`DB_HOST=${config.host}`);
  console.log(`DB_PORT=${config.port}`);
  console.log(`DB_USER=${config.user}`);
  console.log(`DB_NAME=${config.database}`);
  console.log(`DB_PASSWORD=${config.password ? 'terisi' : 'kosong'}`);

  const connection = await mysql.createConnection({
    ...config,
    charset: 'utf8mb4'
  });

  try {
    await connection.query('SELECT 1 AS ok');
    console.log('Database terhubung.');
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error(`Database gagal: ${error.message}`);
  process.exit(1);
});
