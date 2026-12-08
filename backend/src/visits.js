import { Router } from 'express';
import { pool } from './db.js';

export const visitRoutes = Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scoreFields = ['d1', 'd2', 'd3', 'wayfinding', 'cleanliness'];
const answerFields = ['d1', 'd2', 'd3', 'waitingMinutes', 'wayfinding', 'cleanliness', 'queueVisible'];
function fail(status, message, fields) {
  return Object.assign(new Error(message), { status, fields });
}
function id(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || Number(value) > 2147483647) throw fail(400, 'Geçersiz kimlik.');
  return Number(value);
}
export function validateVisit(body) {
  const errors = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Form verileri gerekli.');
  for (const key of ['hospitalId', 'branchId', 'doctorId']) {
    if (!Number.isInteger(body[key]) || body[key] < 1 || body[key] > 2147483647) errors[key] = 'Geçerli bir seçim yapın.';
  }
  if (typeof body.submissionId !== 'string' || !uuid.test(body.submissionId)) errors.submissionId = 'Gönderim kimliği geçersiz. Sayfayı yenileyin.';
  const date = body.visitDate;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(`${date}T12:00:00Z`)) ||
      new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date || date > today || date < '0001-01-01') {
    errors.visitDate = 'Geçerli bir tarih seçin. İleri tarih kabul edilmez.';
  }
  for (const key of scoreFields) {
    if (body[key] !== null && (!Number.isInteger(body[key]) || body[key] < 1 || body[key] > 5)) {
      errors[key] = '1–5 arasında bir puan veya Değerlendiremiyorum seçin.';
    }
  }
  if (body.waitingMinutes !== null && (!Number.isInteger(body.waitingMinutes) || body.waitingMinutes < 0 || body.waitingMinutes > 2147483647)) {
    errors.waitingMinutes = 'Negatif olmayan tam dakika girin veya Randevum yoktu / Hatırlamıyorum seçin.';
  }
  if (body.queueVisible !== null && typeof body.queueVisible !== 'boolean') errors.queueVisible = 'Evet, Hayır veya Kullanmadım seçin.';
  if (Object.keys(errors).length) throw fail(400, 'İşaretlenen alanları kontrol edin.', errors);
  return body;
}

// Önce her ziyaretin kendi iletişim ortalaması, sonra geçerli ziyaretlerin ortalaması.
const communication = `(SELECT avg(answer)::float8 FROM unnest(ARRAY[v.d1,v.d2,v.d3]) AS answer)`;
export async function doctorSummary(db, doctorId) {
  const doctor = (await db.query(`SELECT d.id, d.name, d.hospital_id, d.branch_id,
    h.name AS hospital_name, b.name AS branch_name FROM doctors d
    JOIN hospitals h ON h.id=d.hospital_id JOIN branches b ON b.id=d.branch_id WHERE d.id=$1`, [doctorId])).rows[0];
  if (!doctor) throw fail(404, 'Doktor bulunamadı.');
  const summary = (await db.query(`SELECT avg(visit_score)::float8 AS score,
    count(visit_score)::integer AS count FROM (SELECT ${communication} AS visit_score
    FROM visits v WHERE v.doctor_id=$1) scores`, [doctorId])).rows[0];
  return { doctor, communication: summary };
}
export async function serviceSummary(db, hospitalId, branchId) {
  const summary = (await db.query(`SELECT
    percentile_cont(0.5) WITHIN GROUP (ORDER BY v.waiting_minutes) AS waiting_median,
    count(v.waiting_minutes)::integer AS waiting_count,
    avg(v.wayfinding)::float8 AS wayfinding_average, count(v.wayfinding)::integer AS wayfinding_count,
    avg(v.cleanliness)::float8 AS cleanliness_average, count(v.cleanliness)::integer AS cleanliness_count,
    100.0 * count(*) FILTER (WHERE v.queue_visible=true) / nullif(count(v.queue_visible), 0) AS queue_percentage,
    count(v.queue_visible)::integer AS queue_count
    FROM visits v JOIN doctors d ON d.id=v.doctor_id
    WHERE d.hospital_id=$1 AND d.branch_id=$2`, [hospitalId, branchId])).rows[0];
  return {
    waiting: { value: summary.waiting_median, count: summary.waiting_count },
    wayfinding: { value: summary.wayfinding_average, count: summary.wayfinding_count },
    cleanliness: { value: summary.cleanliness_average, count: summary.cleanliness_count },
    queue: { value: summary.queue_percentage === null ? null : Number(summary.queue_percentage), count: summary.queue_count },
  };
}
visitRoutes.get('/doctors/:id/summary', async (req, res) => {
  res.json({ data: await doctorSummary(pool, id(req.params.id)) });
});
visitRoutes.get('/hospitals/:id/summary', async (req, res) => {
  const hospitalId = id(req.params.id);
  const branchId = id(req.query.branchId);
  const match = await pool.query('SELECT 1 FROM hospital_branches WHERE hospital_id=$1 AND branch_id=$2', [hospitalId, branchId]);
  if (!match.rowCount) throw fail(404, 'Hastane ve branş eşleşmesi bulunamadı.');
  res.json({ data: await serviceSummary(pool, hospitalId, branchId) });
});
visitRoutes.post('/visits', async (req, res) => {
  const body = validateVisit(req.body);
  const { hospitalId, branchId, doctorId, visitDate, submissionId } = body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const match = await client.query(`SELECT id FROM doctors WHERE id=$1 AND hospital_id=$2 AND branch_id=$3 FOR SHARE`, [doctorId, hospitalId, branchId]);
    if (!match.rowCount) throw fail(400, 'Doktor, seçilen hastane ve branşta çalışmıyor.', { doctorId: 'Doktor seçimini yeniden yapın.' });
    const answers = answerFields.map(key => body[key]);
    const inserted = await client.query(`INSERT INTO visits(id, doctor_id, visit_date, d1, d2, d3,
      waiting_minutes, wayfinding, cleanliness, queue_visible)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [submissionId, doctorId, visitDate, ...answers]);
    const visit = (await client.query(`SELECT id, doctor_id AS "doctorId", to_char(visit_date,'YYYY-MM-DD') AS "visitDate",
      d1,d2,d3,waiting_minutes AS "waitingMinutes",wayfinding,cleanliness,queue_visible AS "queueVisible",
      created_at AS "createdAt", ${communication} AS "communicationScore" FROM visits v WHERE id=$1`, [submissionId])).rows[0];
    if (visit.doctorId !== doctorId || visit.visitDate !== visitDate || answerFields.some(key => visit[key] !== body[key])) {
      throw fail(409, 'Bu gönderim kimliği başka bir değerlendirmeye ait. Sayfayı yenileyin.');
    }
    const profile = await doctorSummary(client, doctorId);
    const services = await serviceSummary(client, hospitalId, branchId);
    await client.query('COMMIT');
    res.status(inserted.rowCount ? 201 : 200).json({ data: { visit, profile, services } });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
});
