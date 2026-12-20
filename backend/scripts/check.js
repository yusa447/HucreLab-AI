// HücreLab AI V2.0 — İzole Test Veritabanı (*_test) Üzerinde API & Şema Doğrulama Betiği
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

if (!String(process.env.PGDATABASE || '').endsWith('_test') && process.env.ALLOW_NON_TEST_DB !== '1') {
  throw new Error('Güvenlik koruması: check.js yalnızca *_test veritabanında çalışır (backend/.env.test.example).');
}

import { app } from '../src/app.js';
import { pool } from '../src/db.js';
import { hashPassword, createAuthRoutes, attachSession } from '../src/auth.js';
import { verifyGoogleIdToken, resetJwksCacheForTest } from '../src/google-oidc.js';
import express from 'express';

let server;
async function start() {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function stop() {
  await new Promise((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
}

function getCookie(res) {
  const sc = res.headers.get('set-cookie') || '';
  return sc.split(';')[0] || '';
}

const schema = await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8');
const migration002 = await readFile(new URL('../../database/migrations/002_v2_refinements.sql', import.meta.url), 'utf8');
const migration003 = await readFile(new URL('../../database/migrations/003_single_demo_admin.sql', import.meta.url), 'utf8');
const migration004 = await readFile(new URL('../../database/migrations/004_dataset_source.sql', import.meta.url), 'utf8');
const migration005 = await readFile(new URL('../../database/migrations/005_user_avatar.sql', import.meta.url), 'utf8');
const migration006 = await readFile(new URL('../../database/migrations/006_unique_provider_per_user.sql', import.meta.url), 'utf8');
const migration007 = await readFile(new URL('../../database/migrations/007_he_summary.sql', import.meta.url), 'utf8');
const seedLabs = await readFile(new URL('../../database/seed_demo_labs.sql', import.meta.url), 'utf8');

try {
  await pool.query(schema);
  await pool.query(migration002);
  await pool.query(migration003);
  await pool.query(migration004);
  await pool.query(migration005);
  await pool.query(migration006);
  await pool.query(migration007);
  await pool.query(seedLabs);
  // Test DB'ye geçici tek admin ekle (kullanıcı adı: admin, e-posta: admin@hucrelab.local, şifre: 1234)
  await pool.query(
    `INSERT INTO kullanicilar (kullanici_adi, eposta, parola_ozeti, kullanici_turu, kullanici_turu_tamamlandi, sistem_yetkisi, ad_soyad, aktif)
     VALUES ('admin', 'admin@hucrelab.local', $1, 'akademisyen', true, 'yonetici', 'Test Admin', true)
     ON CONFLICT (lower(kullanici_adi)) WHERE kullanici_adi IS NOT NULL DO UPDATE
       SET eposta = 'admin@hucrelab.local', parola_ozeti = EXCLUDED.parola_ozeti, sistem_yetkisi = 'yonetici', aktif = true`,
    [hashPassword('1234')]
  );
  await pool.query(migration003);
  const activeAdmins = await pool.query("SELECT kullanici_adi, eposta, sistem_yetkisi, aktif FROM kullanicilar WHERE sistem_yetkisi = 'yonetici' AND aktif = true");
  assert.equal(activeAdmins.rowCount, 1);
  assert.equal(activeAdmins.rows[0].kullanici_adi, 'admin');
  assert.equal(activeAdmins.rows[0].eposta, 'admin@hucrelab.local');

  const base = await start();

  // 1. Sağlık ve CORS kontrolü
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  assert.equal((await fetch(`${base}/api/health`, { headers: { Origin: 'http://evil.example' } })).status, 403);

  // 2. Eski hastane API uçları tamamen kaldırılmış olmalı (404)
  for (const legacy of ['/api/hospitals', '/api/branches', '/api/doctors', '/api/visits']) {
    assert.equal((await fetch(`${base}${legacy}`)).status, 404, `Legacy endpoint should be 404: ${legacy}`);
  }

  // 3. Misafir erişimi tamamen engellenmiş olmalı (401)
  for (const prot of ['/api/cells/health', '/api/cells/dashboard', '/api/cells/history', '/api/cells/history/summary', '/api/cells/history/1', '/api/datasets', '/api/datasets/bbbc009v1/samples', '/api/labs', '/api/labs/directory', '/api/admin/overview', '/api/assistant/status']) {
    assert.equal((await fetch(`${base}${prot}`)).status, 401, `Protected endpoint should be 401: ${prot}`);
  }
  assert.equal((await fetch(`${base}/api/assistant/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Merhaba' }) })).status, 401);
  assert.equal((await fetch(`${base}/api/cells/segment`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from('abc') })).status, 401);

  // 4. 4 alanlı kayıt (kullanici_adi, eposta, parola, kullanici_turu) — sistem_yetkisi yükseltme engellenmeli
  const suffix = Date.now();
  const unameA = `usera_${suffix}`;
  const emailA = `usera_${suffix}@test.local`;
  const unameB = `userb_${suffix}`;
  const emailB = `userb_${suffix}@test.local`;
  const regA = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kullanici_adi: unameA,
      eposta: emailA,
      parola: 'TestPass123!',
      kullanici_turu: 'arastirmaci',
      sistem_yetkisi: 'yonetici',
    }),
  });
  assert.equal(regA.status, 201);
  const cookieA = getCookie(regA);
  const userA = (await regA.json()).data.user;
  assert.equal(userA.kullanici_adi, unameA);
  assert.equal(userA.sistem_yetkisi, 'kullanici');
  assert.equal(userA.kullanici_turu, 'arastirmaci');
  assert.equal('telefon' in userA, false);
  assert.equal('adres' in userA, false);
  assert.equal('dogum_tarihi' in userA, false);

  // Normal kullanıcı hem kullanıcı adı hem e-posta ile giriş yapabilmeli, ama adminOnly=true reddedilmeli (403)
  const loginByUsername = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: unameA, parola: 'TestPass123!' }),
  });
  assert.equal(loginByUsername.status, 200);
  const loginByEmail = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: emailA, parola: 'TestPass123!' }),
  });
  assert.equal(loginByEmail.status, 200);
  const normalAsAdmin = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: unameA, parola: 'TestPass123!', adminOnly: true }),
  });
  assert.equal(normalAsAdmin.status, 403);

  // Normal kullanıcı admin paneline erişememeli (403)
  assert.equal((await fetch(`${base}/api/admin/overview`, { headers: { Cookie: cookieA } })).status, 403);

  // 5. Kullanıcı B kaydı + analiz izolasyonu + analiz_adi / arastirmaci_notlari sahiplik kontrolü
  const regB = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: unameB, eposta: emailB, parola: 'TestPass123!', kullanici_turu: 'ogrenci' }),
  });
  assert.equal(regB.status, 201);
  const cookieB = getCookie(regB);
  const userB = (await regB.json()).data.user;

  const ins = await pool.query(
    `INSERT INTO hucre_analizleri
      (kullanici_id, model_adi, cihaz, hucre_sayisi, genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi, ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari)
     VALUES ($1, 'cpdino-vitb', 'cuda:0', 111, 704, 520, 2.1, 60.5, 1900.0, 'Deney A', 'İlk gözlem'),
            ($2, 'cpdino-vitb', 'cuda:0', 222, 704, 520, 2.2, 61.5, 1950.0, 'Deney B', 'B gözlemi')
     RETURNING id, kullanici_id`,
    [userA.id, userB.id]
  );
  const analysisAId = ins.rows.find(r => r.kullanici_id === userA.id).id;
  const analysisBId = ins.rows.find(r => r.kullanici_id === userB.id).id;

  const histA = (await (await fetch(`${base}/api/cells/history`, { headers: { Cookie: cookieA } })).json()).data;
  const histB = (await (await fetch(`${base}/api/cells/history`, { headers: { Cookie: cookieB } })).json()).data;
  assert.equal(histA.length, 1);
  assert.equal(histA[0].hucre_sayisi, 111);
  assert.equal(histA[0].analiz_adi, 'Deney A');
  assert.equal(histA[0].arastirmaci_notlari, 'İlk gözlem');
  assert.equal(histB.length, 1);
  assert.equal(histB[0].hucre_sayisi, 222);

  // Dashboard özeti yalnızca oturum açan kullanıcının kendi analizlerini döndürmeli
  const dashA = (await (await fetch(`${base}/api/cells/dashboard`, { headers: { Cookie: cookieA } })).json()).data;
  const dashB = (await (await fetch(`${base}/api/cells/dashboard`, { headers: { Cookie: cookieB } })).json()).data;
  assert.equal(dashA.totalAnalyses, 1);
  assert.equal(dashA.totalCells, 111);
  assert.equal(dashA.recentAnalyses.length, 1);
  assert.equal(dashB.totalAnalyses, 1);
  assert.equal(dashB.totalCells, 222);

  // Kullanıcı A kendi analiz adını/notunu güncelleyebilmeli, B'nin analizini güncelleyememeli (403)
  const patchOwn = await fetch(`${base}/api/cells/history/${analysisAId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ analiz_adi: 'Güncel Deney A', arastirmaci_notlari: 'Yeni not' }),
  });
  assert.equal(patchOwn.status, 200);
  const patchedRow = (await patchOwn.json()).data;
  assert.equal(patchedRow.analiz_adi, 'Güncel Deney A');
  assert.equal(patchedRow.arastirmaci_notlari, 'Yeni not');

  const patchOther = await fetch(`${base}/api/cells/history/${analysisBId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookieA },
    body: JSON.stringify({ analiz_adi: 'Yetkisiz Deneme', arastirmaci_notlari: '' }),
  });
  assert.equal(patchOther.status, 403);

  // Tekil detay (GET /api/cells/history/:id) sahiplik kontrolü
  assert.equal((await fetch(`${base}/api/cells/history/${analysisAId}`, { headers: { Cookie: cookieA } })).status, 200);
  assert.equal((await fetch(`${base}/api/cells/history/${analysisBId}`, { headers: { Cookie: cookieA } })).status, 403);

  // 0, 1, 2 ve >30 (35) kayıt senaryoları + arama, filtre, sıralama, sayfalama ve exportAll
  const unameC = `userc_${suffix}`;
  const emailC = `userc_${suffix}@test.local`;
  const regC = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: unameC, eposta: emailC, parola: 'TestPass123!', kullanici_turu: 'akademisyen' }),
  });
  assert.equal(regC.status, 201);
  const cookieC = getCookie(regC);
  const userC = (await regC.json()).data.user;

  // 0 kayıt durumu
  const sum0 = (await (await fetch(`${base}/api/cells/history/summary?range=30d`, { headers: { Cookie: cookieC } })).json()).data;
  assert.equal(sum0.stats.totalAnalyses, 0);
  assert.equal(sum0.stats.avgInferenceSeconds, null);
  assert.equal(sum0.stats.minInferenceSeconds, null);
  assert.equal(sum0.dailySeries.length, 0);

  // 35 kayıt ekle (1'i CPU + Türkçe 'Işık Kültür', 34'ü CUDA) -> son 30 sınırını aşar!
  for (let i = 1; i <= 35; i++) {
    const isCpu = i === 1;
    await pool.query(
      `INSERT INTO hucre_analizleri
        (kullanici_id, model_adi, cihaz, hucre_sayisi, genislik, yukseklik, cikarim_suresi_sn, on_plan_yuzdesi, ortalama_hucre_alani_px, analiz_adi, arastirmaci_notlari)
       VALUES ($1, 'cpdino-vitb', $2, $3, 704, 520, $4, 55.5, 1800.0, $5, $6)`,
      [
        userC.id,
        isCpu ? 'cpu' : 'cuda:0',
        100 + i,
        isCpu ? 9.5 : Number((1.0 + i * 0.05).toFixed(3)),
        isCpu ? 'Işık Kültür Örneği' : `Seri Analiz #${i}`,
        isCpu ? 'Şeffaf boyama notu' : `Not ${i}`,
      ]
    );
  }

  // Tüm geçmiş istatistikleri 35 kayıt üzerinden hesaplanmalı (30 ile sınırlı değil!)
  const sum35 = (await (await fetch(`${base}/api/cells/history/summary?range=all`, { headers: { Cookie: cookieC } })).json()).data;
  assert.equal(sum35.stats.totalAnalyses, 35);
  assert.equal(sum35.stats.minInferenceSeconds, 1.1);
  assert(sum35.dailySeries.length >= 1);

  // Sayfalama: sayfa 1 (10 kayıt), sayfa 4 (5 kayıt), exportAll=1 (35 kayıt)
  const p1 = await (await fetch(`${base}/api/cells/history?page=1&pageSize=10&sort=cells&dir=desc`, { headers: { Cookie: cookieC } })).json();
  assert.equal(p1.data.length, 10);
  assert.equal(p1.meta.total, 35);
  assert.equal(p1.meta.totalPages, 4);
  assert.equal(p1.data[0].hucre_sayisi, 135);

  const p4 = await (await fetch(`${base}/api/cells/history?page=4&pageSize=10&sort=cells&dir=desc`, { headers: { Cookie: cookieC } })).json();
  assert.equal(p4.data.length, 5);

  const expAll = await (await fetch(`${base}/api/cells/history?exportAll=1`, { headers: { Cookie: cookieC } })).json();
  assert.equal(expAll.data.length, 35);

  // Türkçe arama (ı/İ/ş) + CPU filtresi
  const trSearch = await (await fetch(`${base}/api/cells/history?q=${encodeURIComponent('ışık')}&device=cpu`, { headers: { Cookie: cookieC } })).json();
  assert.equal(trSearch.data.length, 1);
  assert.equal(trSearch.data[0].cihaz, 'cpu');

  // Kullanıcı C temizliği
  await pool.query('DELETE FROM hucre_analizleri WHERE kullanici_id = $1', [userC.id]);
  await pool.query('DELETE FROM kullanicilar WHERE id = $1', [userC.id]);

  // 6. Admin kullanıcı adı/e-posta/oturum kısıtı: SEED_DEMO_ADMIN=false veya production iken 403, true iken 200
  const prevSeed = process.env.SEED_DEMO_ADMIN;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevDemoPass = process.env.DEMO_ADMIN_PASSWORD;

  // Önce geçerli demo oturumu al
  process.env.SEED_DEMO_ADMIN = 'true';
  process.env.NODE_ENV = 'development';
  const admRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: 'admin', parola: '1234', adminOnly: true }),
  });
  assert.equal(admRes.status, 200);
  const cookieAdm = getCookie(admRes);

  // SEED_DEMO_ADMIN=false iken hem kullanıcı adı hem e-posta girişi hem mevcut oturum engellenmeli
  process.env.SEED_DEMO_ADMIN = 'false';
  process.env.DEMO_ADMIN_PASSWORD = 'different_password';
  assert.equal((await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: 'admin', parola: '1234', adminOnly: true }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eposta: 'admin@hucrelab.local', parola: '1234', adminOnly: true }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/admin/overview`, { headers: { Cookie: cookieAdm } })).status, 401);

  // NODE_ENV=production iken SEED_DEMO_ADMIN=true olsa bile engellenmeli
  process.env.SEED_DEMO_ADMIN = 'true';
  process.env.NODE_ENV = 'production';
  assert.equal((await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici_adi: 'admin', parola: '1234', adminOnly: true }),
  })).status, 403);

  // Yerel demo moduna geri dön ve admin overview erişimini doğrula
  process.env.SEED_DEMO_ADMIN = prevSeed || 'true';
  process.env.NODE_ENV = prevNodeEnv || 'development';
  process.env.DEMO_ADMIN_PASSWORD = prevDemoPass || '1234';
  const ov = await fetch(`${base}/api/admin/overview`, { headers: { Cookie: cookieAdm } });
  assert.equal(ov.status, 200);
  const ovData = (await ov.json()).data;
  assert(ovData.userCount >= 3);
  assert(ovData.summary.totalAnalyses >= 2);

  // Admin sunucu taraflı sayfalı kullanıcılar ve analizler uçları (normal kullanıcı 403, admin 200)
  assert.equal((await fetch(`${base}/api/admin/users`, { headers: { Cookie: cookieA } })).status, 403);
  assert.equal((await fetch(`${base}/api/admin/analyses`, { headers: { Cookie: cookieA } })).status, 403);
  const admUsers = await (await fetch(`${base}/api/admin/users?page=1&pageSize=10`, { headers: { Cookie: cookieAdm } })).json();
  assert(admUsers.meta.total >= 3 && Array.isArray(admUsers.data));
  const admAnalyses = await (await fetch(`${base}/api/admin/analyses?page=1&pageSize=15`, { headers: { Cookie: cookieAdm } })).json();
  assert(admAnalyses.meta.total >= 2 && Array.isArray(admAnalyses.data));

  // Araştırma laboratuvarları: normal kullanıcı yalnızca salt okunur /api/labs/directory erişebilir; /api/labs ve PATCH yalnızca yöneticiye açıktır
  const userDirRes = await fetch(`${base}/api/labs/directory`, { headers: { Cookie: cookieA } });
  assert.equal(userDirRes.status, 200);
  const userDirRows = (await userDirRes.json()).data;
  assert(Array.isArray(userDirRows) && userDirRows.length >= 3);
  for (const field of ['id', 'ad', 'ornek_sayisi', 'kurulus_tarihi', 'gorsel_url', 'adres', 'telefon', 'aciklama']) {
    assert(Object.hasOwn(userDirRows[0], field), `Missing lab field: ${field}`);
  }
  assert.equal((await fetch(`${base}/api/labs`, { headers: { Cookie: cookieA } })).status, 403);
  assert.equal((await fetch(`${base}/api/labs/1`, {
    method: 'PATCH',
    headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ad: 'Yetkisiz', ornek_sayisi: 1, kurulus_tarihi: '2024-01-01', adres: 'X', telefon: '000' }),
  })).status, 403);
  const admLabsRes = await fetch(`${base}/api/labs`, { headers: { Cookie: cookieAdm } });
  assert.equal(admLabsRes.status, 200);
  const origLab1 = (await admLabsRes.json()).data.find(l => l.id === 1);
  assert(origLab1);
  const patchLabRes = await fetch(`${base}/api/labs/1`, {
    method: 'PATCH',
    headers: { Cookie: cookieAdm, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...origLab1, ornek_sayisi: origLab1.ornek_sayisi + 1 }),
  });
  assert.equal(patchLabRes.status, 200);
  assert.equal((await patchLabRes.json()).data.ornek_sayisi, origLab1.ornek_sayisi + 1);
  // Orijinal değere geri döndür
  assert.equal((await fetch(`${base}/api/labs/1`, {
    method: 'PATCH',
    headers: { Cookie: cookieAdm, 'Content-Type': 'application/json' },
    body: JSON.stringify(origLab1),
  })).status, 200);

  // Veri seti API güvenlik & path traversal testi (oturumlu)
  const dsList = await fetch(`${base}/api/datasets`, { headers: { Cookie: cookieA } });
  assert.equal(dsList.status, 200);
  const badTraversal = await fetch(`${base}/api/datasets/bbbc009v1/samples/..%2F..%2Fbackend%2F.env/file?kind=original`, {
    headers: { Cookie: cookieA },
  });
  assert.equal(badTraversal.status, 400);
  const badKind = await fetch(`${base}/api/datasets/bbbc009v1/samples/6hr-001-DIC/file?kind=../../etc/passwd`, {
    headers: { Cookie: cookieA },
  });
  assert.equal(badKind.status, 400);

  // 6b. Profil fotoğrafı güvenlik, yeniden kodlama ve 2 kullanıcı izolasyonu testleri
  assert.equal((await fetch(`${base}/api/auth/avatar`)).status, 401);
  assert.equal((await fetch(`${base}/api/auth/avatar`, { method: 'POST', body: Buffer.from('x') })).status, 401);
  assert.equal((await fetch(`${base}/api/auth/avatar`, { method: 'DELETE' })).status, 401);
  // Bozuk PNG başlığı reddedilmeli
  const corruptPng = await fetch(`${base}/api/auth/avatar`, {
    method: 'POST',
    headers: { Cookie: cookieA, 'Content-Type': 'image/png' },
    body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]),
  });
  assert.equal(corruptPng.status, 400);
  // SVG reddedilmeli
  const svgRes = await fetch(`${base}/api/auth/avatar`, {
    method: 'POST',
    headers: { Cookie: cookieA, 'Content-Type': 'image/svg+xml' },
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  });
  assert.equal(svgRes.status, 400);
  // >5 MB reddedilmeli
  const bigRes = await fetch(`${base}/api/auth/avatar`, {
    method: 'POST',
    headers: { Cookie: cookieA, 'Content-Type': 'image/png' },
    body: Buffer.alloc(5 * 1024 * 1024 + 64, 0),
  });
  assert.equal(bigRes.status, 413);
  // Gerçek 1x1 PNG yükleme -> 200 + yeniden kodlama + 2 kullanıcı izolasyonu
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const upRes = await fetch(`${base}/api/auth/avatar`, {
    method: 'POST',
    headers: { Cookie: cookieA, 'Content-Type': 'application/octet-stream' },
    body: tinyPng,
  });
  assert.equal(upRes.status, 200);
  const upJson = await upRes.json();
  assert.equal(upJson.data.user.ozel_profil_fotografi, true);
  assert(upJson.data.width <= 256 && upJson.data.height <= 256);

  const avA = await fetch(`${base}/api/auth/avatar`, { headers: { Cookie: cookieA } });
  assert.equal(avA.status, 200);
  assert(['image/webp', 'image/png'].includes(avA.headers.get('content-type')));
  assert.equal(avA.headers.get('x-content-type-options'), 'nosniff');
  // Kullanıcı B, Kullanıcı A'nın fotoğrafını göremez veya silemez
  assert.equal((await fetch(`${base}/api/auth/avatar`, { headers: { Cookie: cookieB } })).status, 404);
  assert.equal((await fetch(`${base}/api/auth/avatar`, { method: 'DELETE', headers: { Cookie: cookieB } })).status, 200);
  assert.equal((await fetch(`${base}/api/auth/avatar`, { headers: { Cookie: cookieA } })).status, 200);
  // Kullanıcı A kendi fotoğrafını kaldırır -> varsayılan Nabız avatarına döner
  const delA = await fetch(`${base}/api/auth/avatar?resetDefault=1`, { method: 'DELETE', headers: { Cookie: cookieA } });
  assert.equal(delA.status, 200);
  const delAJson = await delA.json();
  assert.equal(delAJson.data.user.ozel_profil_fotografi, false);
  assert.equal(delAJson.data.user.profil_gorsel_url, 'assets/nabiz/nabiz-fallback.png');
  assert.equal((await fetch(`${base}/api/auth/avatar`, { headers: { Cookie: cookieA } })).status, 404);

  // 7. Şema doğrulaması: kullanicilar tablosunda telefon/adres/dogum_tarihi yok, arastirma_laboratuvarlari'nda adres/telefon var
  const userCols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='kullanicilar'")).rows.map(r => r.column_name);
  assert.equal(userCols.includes('telefon'), false);
  assert.equal(userCols.includes('adres'), false);
  assert.equal(userCols.includes('dogum_tarihi'), false);
  assert.equal(userCols.includes('kullanici_adi'), true);
  assert.equal(userCols.includes('kullanici_turu_tamamlandi'), true);

  const labCols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='arastirma_laboratuvarlari'")).rows.map(r => r.column_name);
  assert.equal(labCols.includes('adres'), true);
  assert.equal(labCols.includes('telefon'), true);

  // 8. Google OAuth kimlik bilgileri yokken 503 döndürmeli + Demo admin engeli + RS256 ID Token kriptografik doğrulaması
  if (!process.env.GOOGLE_CLIENT_ID) {
    assert.equal((await fetch(`${base}/api/auth/google`, { redirect: 'manual' })).status, 503);
    assert.equal((await fetch(`${base}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: 'TestPass123!' }),
    })).status, 503);
  }
  // Yerel demo admin hesabına Google bağlama her durumda 403 engellenmeli
  assert.equal((await fetch(`${base}/api/auth/google/link/start`, {
    method: 'POST',
    headers: { Cookie: cookieAdm, 'Content-Type': 'application/json' },
    body: JSON.stringify({ parola: '1234' }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/auth/google/link/start`, { method: 'POST' })).status, 401);

  // RS256 Google ID Token doğrulama birim testi (geçerli imza, bozuk imza, yanlış nonce, süresi dolmuş, yanlış aud)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-1', alg: 'RS256', use: 'sig' };
  const signJwt = (payload, kid = 'test-kid-1', key = privateKey) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url');
    return `${h}.${p}.${sig}`;
  };
  const mockJwksFetcher = async () => ({
    ok: true,
    headers: new Headers({ 'cache-control': 'max-age=60' }),
    json: async () => ({ keys: [pubJwk] }),
  });
  resetJwksCacheForTest();
  const nowSec = Math.floor(Date.now() / 1000);
  const validTok = signJwt({
    iss: 'https://accounts.google.com',
    aud: 'test-client-id',
    sub: 'google-sub-12345',
    email: 'researcher@example.com',
    email_verified: true,
    nonce: 'nonce-abc-999',
    iat: nowSec - 10,
    exp: nowSec + 300,
  });
  const verified = await verifyGoogleIdToken(validTok, {
    expectedAudience: 'test-client-id',
    expectedNonce: 'nonce-abc-999',
    fetcher: mockJwksFetcher,
    nowSec,
  });
  assert.equal(verified.sub, 'google-sub-12345');
  assert.equal(verified.email, 'researcher@example.com');
  await assert.rejects(() => verifyGoogleIdToken(validTok, { expectedAudience: 'wrong-aud', expectedNonce: 'nonce-abc-999', fetcher: mockJwksFetcher, nowSec }), /invalid_audience/);
  await assert.rejects(() => verifyGoogleIdToken(validTok, { expectedAudience: 'test-client-id', expectedNonce: 'wrong-nonce', fetcher: mockJwksFetcher, nowSec }), /invalid_nonce/);
  await assert.rejects(() => verifyGoogleIdToken(validTok + 'x', { expectedAudience: 'test-client-id', expectedNonce: 'nonce-abc-999', fetcher: mockJwksFetcher, nowSec }), /invalid_signature/);
  const expiredTok = signJwt({
    iss: 'https://accounts.google.com', aud: 'test-client-id', sub: 's1', email: 'a@b.c', email_verified: true,
    nonce: 'n1', iat: nowSec - 1000, exp: nowSec - 500,
  });
  await assert.rejects(() => verifyGoogleIdToken(expiredTok, { expectedAudience: 'test-client-id', expectedNonce: 'n1', fetcher: mockJwksFetcher, nowSec }), /expired/);
  resetJwksCacheForTest();

  // Simüle edilmiş uçtan uca Google hesap bağlama testi (gerçek Google Cloud kimlik bilgileri yokken izole mock fetcher ile)
  const prevGId = process.env.GOOGLE_CLIENT_ID;
  const prevGSec = process.env.GOOGLE_CLIENT_SECRET;
  const prevGRed = process.env.GOOGLE_REDIRECT_URI;
  process.env.GOOGLE_CLIENT_ID = 'sim-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'sim-client-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1/api/auth/google/callback';
  let simServer;
  try {
    let nextSub = `sim-google-sub-${suffix}`;
    let nextNonce = '';
    const simApp = express();
    simApp.use(express.json());
    simApp.use(attachSession(pool));
    simApp.use('/api/auth', createAuthRoutes({
      db: pool,
      fetcher: async (url) => {
        if (String(url).includes('/certs')) return mockJwksFetcher();
        const t = signJwt({
          iss: 'https://accounts.google.com',
          aud: 'sim-client-id',
          sub: nextSub,
          email: 'sim.linked@example.com',
          email_verified: true,
          nonce: nextNonce,
          iat: Math.floor(Date.now() / 1000) - 5,
          exp: Math.floor(Date.now() / 1000) + 300,
        });
        return { ok: true, json: async () => ({ id_token: t, access_token: 'sim-access' }) };
      },
    }));
    simServer = simApp.listen(0, '127.0.0.1');
    await once(simServer, 'listening');
    const simBase = `http://127.0.0.1:${simServer.address().port}`;

    // Yanlış şifre -> 401
    assert.equal((await fetch(`${simBase}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: 'WrongPass!' }),
    })).status, 401);

    // Demo admin -> 403
    assert.equal((await fetch(`${simBase}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieAdm, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: '1234' }),
    })).status, 403);

    // Kullanıcı A geçerli şifreyle başlatır -> state + nonce alır -> callback bağlar
    const startA = await fetch(`${simBase}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: 'TestPass123!' }),
    });
    assert.equal(startA.status, 200);
    const stateCookieA = getCookie(startA);
    const redUrlA = new URL((await startA.json()).data.redirectUrl);
    const stateA = redUrlA.searchParams.get('state');
    nextNonce = redUrlA.searchParams.get('nonce');

    // Oturum uyuşmazlığı: Kullanıcı B, Kullanıcı A'nın state'iyle callback çağırırsa -> session_mismatch
    // (Tek kullanımlık olduğu için önce ayrı bir state ile test edelim)
    const startMismatch = await fetch(`${simBase}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: 'TestPass123!' }),
    });
    const mismatchCookie = getCookie(startMismatch);
    const mismatchState = new URL((await startMismatch.json()).data.redirectUrl).searchParams.get('state');
    const cbMismatch = await fetch(`${simBase}/api/auth/google/callback?code=abc&state=${mismatchState}`, {
      headers: { Cookie: `${cookieB}; ${mismatchCookie}` },
      redirect: 'manual',
    });
    assert(cbMismatch.headers.get('location').includes('link_error=session_mismatch'));

    // Şimdi Kullanıcı A'nın gerçek callback'i -> link_status=linked
    const cbA = await fetch(`${simBase}/api/auth/google/callback?code=abc&state=${stateA}`, {
      headers: { Cookie: `${cookieA}; ${stateCookieA}` },
      redirect: 'manual',
    });
    assert(cbA.headers.get('location').includes('link_status=linked'));

    // Kullanıcı A'nın rolü/türü değişmemiş ve google_bagli=true olmalı
    const meA = (await (await fetch(`${simBase}/api/auth/me`, { headers: { Cookie: cookieA } })).json()).data.user;
    assert.equal(meA.google_bagli, true);
    assert.equal(meA.sistem_yetkisi, 'kullanici');
    assert.equal(meA.kullanici_turu, 'arastirmaci');

    // Kullanıcı B aynı Google sub'ını bağlamaya çalışırsa -> already_used
    const startB = await fetch(`${simBase}/api/auth/google/link/start`, {
      method: 'POST',
      headers: { Cookie: cookieB, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parola: 'TestPass123!' }),
    });
    assert.equal(startB.status, 200);
    const stateCookieB = getCookie(startB);
    const redUrlB = new URL((await startB.json()).data.redirectUrl);
    nextNonce = redUrlB.searchParams.get('nonce');
    const cbB = await fetch(`${simBase}/api/auth/google/callback?code=abc&state=${redUrlB.searchParams.get('state')}`, {
      headers: { Cookie: `${cookieB}; ${stateCookieB}` },
      redirect: 'manual',
    });
    assert(cbB.headers.get('location').includes('link_error=already_used'));
  } finally {
    if (simServer?.listening) simServer.close();
    if (prevGId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevGId;
    if (prevGSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevGSec;
    if (prevGRed === undefined) delete process.env.GOOGLE_REDIRECT_URI; else process.env.GOOGLE_REDIRECT_URI = prevGRed;
    resetJwksCacheForTest();
  }

  // 9. Türkçe tablolar dışında eski 7 hastane tablosu olmamalı
  const tables = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r => r.tablename);
  assert.deepEqual(tables, ['arastirma_laboratuvarlari', 'bagli_hesaplar', 'hucre_analizleri', 'kullanici_oturumlari', 'kullanicilar']);

  // Test kullanıcılarını temizle
  await pool.query('DELETE FROM hucre_analizleri WHERE kullanici_id IN ($1, $2)', [userA.id, userB.id]);
  await pool.query('DELETE FROM kullanicilar WHERE id IN ($1, $2)', [userA.id, userB.id]);

  console.log('HUCRELAB_V2_BACKEND_CHECK_ALL_PASS');
} finally {
  if (server?.listening) await stop();
  await pool.end();
}
