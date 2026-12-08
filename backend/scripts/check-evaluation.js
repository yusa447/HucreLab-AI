import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
if (!String(process.env.PGDATABASE || '').endsWith('_test') && process.env.ALLOW_NON_TEST_DB !== '1') {
  throw new Error('Güvenlik koruması: check-evaluation.js yalnızca *_test veritabanında çalışır (backend/.env.test.example).');
}
import { pool } from '../src/db.js';
import { doctorSummary, serviceSummary, validateVisit } from '../src/visits.js';

const base = `http://127.0.0.1:${process.env.PORT ?? 3000}/api`;
const submissionId = randomUUID();
const nullSubmissionId = randomUUID();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const valid = { submissionId, hospitalId: 1, branchId: 1, doctorId: 1, visitDate: today,
  d1: 5, d2: 4, d3: 3, waitingMinutes: 0, wayfinding: 4, cleanliness: 1, queueVisible: true };
const client = await pool.connect();
async function post(body) {
  return fetch(`${base}/visits`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: process.env.FRONTEND_ORIGIN }, body: JSON.stringify(body) });
}
try {
  for (const patch of [{ d1: undefined }, { waitingMinutes: -1 }, { waitingMinutes: 1.5 }, { queueVisible: 'false' }, { visitDate: '2099-01-01' }, { visitDate: '2026-02-30' }]) {
    assert.throws(() => validateVisit({ ...valid, ...patch }), error => error.status === 400);
  }
  const preflight = await fetch(`${base}/visits`, { method: 'OPTIONS', headers: { Origin: process.env.FRONTEND_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(preflight.status, 204);
  assert(preflight.headers.get('access-control-allow-methods').includes('POST'));
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'Content-Type');
  const first = await post(valid);
  assert.equal(first.status, 201, await first.clone().text());
  const created = (await first.json()).data;
  assert.equal(created.visit.communicationScore, 4);
  assert.equal(created.visit.cleanliness, 1);
  assert.equal(created.visit.waitingMinutes, 0);
  assert.equal((await post(valid)).status, 200);
  assert.equal((await client.query('SELECT count(*)::integer AS count FROM visits WHERE id=$1', [submissionId])).rows[0].count, 1);
  assert.equal((await post({ ...valid, cleanliness: 2 })).status, 409);
  assert.equal((await post({ ...valid, hospitalId: 2 })).status, 400);
  assert.equal((await post({ ...valid, d2: undefined })).status, 400);
  assert.equal((await post({ ...valid, waitingMinutes: -1 })).status, 400);
  assert.equal((await post({ ...valid, waitingMinutes: 1.5 })).status, 400);
  assert.equal((await post({ ...valid, visitDate: '2099-01-01' })).status, 400);
  assert.equal((await fetch(`${base}/doctors/1/summary`)).status, 200);
  assert.equal((await fetch(`${base}/hospitals/1/summary?branchId=1`)).status, 200);
  const nullResponse = await post({ ...valid, submissionId: nullSubmissionId, d1: null, d2: null, d3: null,
    waitingMinutes: null, wayfinding: null, cleanliness: null, queueVisible: null });
  assert.equal(nullResponse.status, 201);
  const nullData = (await nullResponse.json()).data;
  assert.equal(nullData.visit.communicationScore, null);
  assert.equal(nullData.profile.communication.count, created.profile.communication.count);
  assert.equal(nullData.services.waiting.count, created.services.waiting.count);
  assert.equal(nullData.services.queue.count, created.services.queue.count);
  await client.query('BEGIN');
  const doctorId = 1000000000 + Math.floor(Math.random() * 1000000000);
  await client.query('INSERT INTO doctors(id,hospital_id,branch_id,name) VALUES ($1,1,1,$2)', [doctorId, 'Geçici kabul testi doktoru']);
  const empty = await doctorSummary(client, doctorId);
  assert.equal(empty.communication.score, null);
  assert.equal(empty.communication.count, 0);
  // Hizmet kabul örneğini diğer demo verilerinden ayırmak için transaction içi hastane/branş.
  const hospitalId = doctorId;
  await client.query('INSERT INTO hospitals(id,name) VALUES ($1,$2)', [hospitalId, 'Geçici kabul testi hastanesi']);
  await client.query('INSERT INTO hospital_branches(hospital_id,branch_id) VALUES ($1,1)', [hospitalId]);
  await client.query('UPDATE doctors SET hospital_id=$1 WHERE id=$2', [hospitalId, doctorId]);
  const emptyServices = await serviceSummary(client, hospitalId, 1);
  assert.equal(emptyServices.waiting.value, null);
  assert.equal(emptyServices.queue.value, null);
  assert.equal(emptyServices.waiting.count, 0);
  for (const [i, minutes] of [0, 10, 20, 90, null].entries()) {
    await client.query(`INSERT INTO visits(doctor_id,visit_date,d1,d2,d3,waiting_minutes,wayfinding,cleanliness,queue_visible)
      VALUES ($1,CURRENT_DATE,$2,$3,$4,$5,$6,$7,$8)`, [doctorId, i === 0 ? 5 : null, i === 0 ? 4 : null, i === 0 ? 3 : null,
      minutes, i === 0 ? 4 : null, i === 0 ? 1 : null, [true, true, false, null, null][i]]);
  }
  const profile = await doctorSummary(client, doctorId);
  assert.equal(profile.communication.score, 4);
  assert.equal(profile.communication.count, 1);
  const services = await serviceSummary(client, hospitalId, 1);
  assert.equal(services.waiting.value, 15);
  assert.equal(services.waiting.count, 4);
  assert(Math.abs(services.queue.value - 66.6666666667) < 0.000001);
  assert.equal(services.queue.count, 3);
  assert.equal(services.cleanliness.value, 1);
  assert.equal(services.cleanliness.count, 1);
  await client.query(`UPDATE visits SET d1=5,d2=4,d3=NULL WHERE doctor_id=$1 AND waiting_minutes=10`, [doctorId]);
  assert.equal((await doctorSummary(client, doctorId)).communication.score, 4.25);
  assert.equal((await doctorSummary(client, doctorId)).communication.count, 2);
  await client.query('ROLLBACK');
  console.log('BAŞARILI: 3000 portunda gerçek POST → tek PostgreSQL ziyareti; tekrar gönderimde kopya yok.');
  console.log('BAŞARILI: 5/4/3 → 4/5, 1 geçerli ziyaret; temizlik=1 iletişim puanını değiştirmedi.');
  console.log('BAŞARILI: 0/10/20/90/NULL → medyan 15 dakika (n=4); Evet/Evet/Hayır/Kullanmadım → %66,7 (n=3).');
  console.log('BAŞARILI: eksik yanıt, ileri/geçersiz tarih, doktor eşleşmesi, negatif/kesirli süre, CORS ve boş veri.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.query('DELETE FROM visits WHERE id=$1', [submissionId]);
  await client.query('DELETE FROM visits WHERE id=$1', [nullSubmissionId]);
  client.release();
  await pool.end();
}
