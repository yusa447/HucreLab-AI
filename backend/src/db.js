import pg from 'pg';

for (const key of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD']) {
  if (!process.env[key]) throw new Error(`Eksik ortam değişkeni: ${key}`);
}

export const pool = new pg.Pool({
  connectionTimeoutMillis: 3000,
  statement_timeout: 5000,
  options: '-c timezone=Europe/Istanbul',
});
pool.on('error', () => console.error('Veritabanı bağlantısı kesildi.'));
