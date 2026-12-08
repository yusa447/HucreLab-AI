import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
if (!String(process.env.PGDATABASE || '').endsWith('_test') && process.env.ALLOW_NON_TEST_DB !== '1') {
  throw new Error('Güvenlik koruması: check.js yalnızca *_test veritabanında çalışır (backend/.env.test.example).');
}
import { app } from '../src/app.js';
import { pool } from '../src/db.js';

let server;
let persistedVisit;
let persistedReport;
async function start() {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function stop() {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
const seed = await readFile(new URL('../../database/seed.sql', import.meta.url), 'utf8');
const schema = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8');
const client = await pool.connect();
try {
  let base = await start();
  const response = await fetch(`${base}/api/hospitals`);
  assert.equal(response.status, 200);
  const hospitals = (await response.json()).data;
  const dbHospitals = (await client.query('SELECT id, name FROM hospitals ORDER BY id')).rows;
  assert.deepEqual(hospitals, dbHospitals);
  assert(hospitals.some(h => h.id === 1));
  assert(hospitals.some(h => h.id === 2));
  assert.equal((await (await fetch(`${base}/api/doctors`)).json()).data.length >= 6, true);
  assert.equal((await (await fetch(`${base}/api/doctors?hospitalId=1&branchId=2`)).json()).data[0].id, 2);
  assert.equal((await (await fetch(`${base}/api/branches?hospitalId=1`)).json()).data.length, 3);
  assert.equal((await fetch(`${base}/api/doctors?hospitalId=1%20OR%201=1`)).status, 400);
  assert.equal((await fetch(`${base}/api/hospitals`, { headers: { Origin: 'http://example.com' } })).status, 403);
  const allowed = await fetch(`${base}/api/hospitals`, { headers: { Origin: process.env.FRONTEND_ORIGIN } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), process.env.FRONTEND_ORIGIN);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  // Geçici kullanıcı kayıtları: tekrar kurulum bunları değiştirmemeli. Sonunda rollback yapılır.
  await client.query('BEGIN');
  const visit = (await client.query(`INSERT INTO visits(doctor_id, visit_date, d1, d2, d3, waiting_minutes)
    VALUES ($1, CURRENT_DATE, $2, $3, $4, $5) RETURNING id`, [1, 5, 4, null, 0])).rows[0];
  const report = (await client.query(`INSERT INTO reports(hospital_id, branch_id, category, title, description)
    VALUES ($1, $2, $3, $4, $5) RETURNING id`, [1, 1, 'diger', 'Kontrol', 'Geçici altyapı kontrol kaydı.'])).rows[0];
  await client.query(`INSERT INTO report_events(report_id, status, explanation) VALUES ($1, $2, $3)`, [report.id, 'alindi', 'Bildirim alındı.']);
  const before = (await client.query('SELECT (SELECT count(*) FROM visits) AS visits, (SELECT count(*) FROM reports) AS reports')).rows[0];
  await client.query(schema);
  await client.query(seed);
  await client.query(seed);
  assert.deepEqual((await client.query('SELECT (SELECT count(*) FROM visits) AS visits, (SELECT count(*) FROM reports) AS reports')).rows[0], before);
  assert.equal((await client.query('SELECT waiting_minutes, d3 FROM visits WHERE id=$1', [visit.id])).rows[0].waiting_minutes, 0);
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM reports WHERE id=$1', [report.id])).rows[0].count, 1);
  await client.query('ROLLBACK');
  const dates = (await client.query(`SELECT count(*) FILTER (WHERE visit_date >= CURRENT_DATE - 30)::integer AS recent,
    count(*) FILTER (WHERE visit_date < CURRENT_DATE - 30)::integer AS older FROM visits`)).rows[0];
  assert(dates.recent > 0 && dates.older > 0);
  // Commit edilmiş iki kayıt yeni API örneğinden sonra da okunabilmeli.
  persistedVisit = (await client.query(`INSERT INTO visits(doctor_id, visit_date, waiting_minutes)
    VALUES ($1, CURRENT_DATE, $2) RETURNING id`, [1, 0])).rows[0].id;
  persistedReport = (await client.query(`INSERT INTO reports(hospital_id, branch_id, category, title, description)
    VALUES ($1, $2, $3, $4, $5) RETURNING id`, [1, 1, 'diger', 'Kalıcılık kontrolü', 'Geçici test kaydı.'])).rows[0].id;
  await client.query(`INSERT INTO report_events(report_id, status, explanation) VALUES ($1, $2, $3)`, [persistedReport, 'alindi', 'Bildirim alındı.']);
  await stop();
  base = await start();
  assert.deepEqual((await (await fetch(`${base}/api/hospitals`)).json()).data, hospitals);
  // Başka bağlantı üzerinden okuma: uygulama belleğinden/aynı işlemden gelmez.
  assert.equal((await pool.query('SELECT id FROM visits WHERE id=$1', [persistedVisit])).rowCount, 1);
  assert.equal((await pool.query('SELECT id FROM reports WHERE id=$1', [persistedReport])).rowCount, 1);
  console.log('BAŞARILI: Gerçek PostgreSQL → API hastaneleri, filtreler, CORS, yeniden kurulum, NULL/0 ve API yeniden başlatma.');
  console.log(JSON.stringify(hospitals, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  if (persistedReport) {
    await client.query('DELETE FROM report_events WHERE report_id=$1', [persistedReport]);
    await client.query('DELETE FROM reports WHERE id=$1', [persistedReport]);
  }
  if (persistedVisit) await client.query('DELETE FROM visits WHERE id=$1', [persistedVisit]);
  if (server?.listening) await stop();
  client.release();
  await pool.end();
}
