import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
if (!String(process.env.PGDATABASE || '').endsWith('_test') && process.env.ALLOW_NON_TEST_DB !== '1') {
  throw new Error('Güvenlik koruması: check-wizard.js yalnızca *_test veritabanında çalışır (backend/.env.test.example).');
}
import { EvaluationFlow } from '../../frontend/evaluation-flow.mjs';
import { pool } from '../src/db.js';

const base = `http://127.0.0.1:${process.env.PORT ?? 3000}/api`;
const submissionId = randomUUID();
const flow = new EvaluationFlow(submissionId);
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const count = async () => (await pool.query('SELECT count(*)::integer AS count FROM visits WHERE id=$1', [submissionId])).rows[0].count;
let sends = 0;
async function post(body) {
  sends++;
  const response = await fetch(`${base}/visits`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: process.env.FRONTEND_ORIGIN }, body: JSON.stringify(body) });
  assert([200, 201].includes(response.status), await response.clone().text());
  return (await response.json()).data;
}
try {
  assert.equal(flow.stage, 'visit');
  assert.equal(flow.result, null);
  flow.begin({ hospitalId: 1, branchId: 1, doctorId: 1, visitDate: date });
  flow.answer(5); flow.answer(4); flow.answer(3);
  assert.equal(flow.index, 3);
  assert.throws(() => flow.answer(-1));
  assert.throws(() => flow.answer(2.5));
  assert.equal(flow.index, 3);
  flow.answer(25);
  assert.equal(flow.index, 4);
  flow.back();
  assert.equal(flow.index, 3);
  assert.equal(flow.answers.waitingMinutes, 25);
  flow.answer(0);
  assert.equal(flow.answers.waitingMinutes, 0);
  flow.answer(4); flow.answer(1);
  assert.equal(flow.index, 6);
  assert.equal(flow.stage, 'questions');
  assert.equal(sends, 0);
  assert.equal(await count(), 0);
  assert.equal(flow.pending, null);
  assert.equal(flow.result, null);
  flow.answer(true);
  assert.equal(flow.stage, 'ready');
  assert.equal(flow.answer(true), false); // Yedinci cevaba ikinci tıklama yeni gönderim hazırlamaz.
  const originalBody = JSON.stringify(flow.pending);
  const failed = flow.save(async body => {
    await post(body); // Sunucu commit etti; yanıt istemciye ulaşmamış gibi davran.
    throw new Error('Kabul testi: kayıt sonrası yanıt kaybı.');
  });
  assert.equal(flow.stage, 'saving');
  assert.equal(flow.result, null);
  assert.equal(await flow.save(post), false); // Çift tıklama / eşzamanlı tekrar deneme.
  await failed;
  assert.equal(flow.stage, 'error');
  assert.equal(flow.result, null);
  assert.equal(await count(), 1);
  assert.equal(flow.answers.waitingMinutes, 0);
  assert.equal(flow.back(), false); // Belirsiz kayıt sonucunda yeniden denenecek içerik sabittir.
  assert.equal(JSON.stringify(flow.pending), originalBody);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const retried = flow.save(async body => { await gate; return post(body); });
  assert.equal(flow.stage, 'saving');
  assert.equal(flow.result, null);
  assert.equal(await flow.save(post), false);
  release();
  assert.equal(await retried, true);
  assert.equal(flow.stage, 'report');
  assert.equal(flow.result.visit.communicationScore, 4);
  assert.equal(flow.result.visit.waitingMinutes, 0);
  assert.equal(flow.result.visit.id, submissionId);
  assert.equal(await count(), 1);
  assert.equal(sends, 2); // İlk istek + belirsiz yanıt sonrası tekrar: toplam tek kayıt.
  const record = (await pool.query('SELECT d1,d2,d3,waiting_minutes,cleanliness FROM visits WHERE id=$1', [submissionId])).rows[0];
  assert.deepEqual(record, { d1: 5, d2: 4, d3: 3, waiting_minutes: 0, cleanliness: 1 });
  assert.equal(await flow.save(post), false);
  const notApplicable = new EvaluationFlow(randomUUID());
  notApplicable.begin({ hospitalId: 1, branchId: 1, doctorId: 1, visitDate: date });
  for (let i = 0; i < 7; i++) notApplicable.answer(null);
  assert.equal(notApplicable.stage, 'ready');
  assert.equal(notApplicable.pending.waitingMinutes, null);
  console.log('BAŞARILI: 5/4/3, bekleme 25 → Geri → 0; ilk altı cevapta istek/kayıt yok.');
  console.log('BAŞARILI: Yedinci cevapta tek gönderim; PostgreSQL: d1=5 d2=4 d3=3 waiting_minutes=0.');
  console.log('BAŞARILI: Yanıt kaybında rapor açılmadı; cevaplar korundu; çift tıklama ve tekrar deneme toplam tek kayıt üretti.');
  console.log('BAŞARILI: Başarıdan sonra rapor, kişisel iletişim puanı 4/5; tüm uygulanamaz yanıtlar kabul edildi.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.query('DELETE FROM visits WHERE id=$1', [submissionId]);
  await pool.end();
}
