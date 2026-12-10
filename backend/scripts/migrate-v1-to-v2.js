// V1 (hasta_sesi) -> V2 (hucrelab_ai) güvenli, salt-okunur kaynaklı veri geçiş betiği.
// - V1 hasta_sesi veritabanında HİÇBİR değişiklik veya silme yapmaz.
// - E-postası olmayan V1 hesaplarına sahte e-posta üretmez ve hesapları silmez;
//   eposta=NULL, eposta_gecis_gerekli=true ve eski_kullanici_adi ile güvenle taşır.
// - Eski anonim hucre_analizleri kayıtlarını (user_id=NULL) kaybetmez ve rastgele kullanıcıya atamaz.

import pg from 'pg';

const v1DbName = process.env.V1_PGDATABASE || 'hasta_sesi';
const v2DbName = process.env.PGDATABASE || 'hucrelab_ai';

if (v1DbName === v2DbName) {
  console.error('Hata: Kaynak (V1) ve hedef (V2) veritabanı aynı olamaz.');
  process.exit(1);
}

const baseCfg = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'hasta_sesi',
  password: process.env.PGPASSWORD || '',
};

const v1Pool = new pg.Pool({ ...baseCfg, database: v1DbName });
const v2Pool = new pg.Pool({ ...baseCfg, database: v2DbName });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

try {
  const hasUsersTbl = Boolean((await v1Pool.query("SELECT to_regclass('public.users') AS tbl")).rows[0]?.tbl);
  const v1Users = hasUsersTbl
    ? await v1Pool.query(
        `SELECT id, username, email, password_hash, role, full_name, avatar_url, is_active, created_at
         FROM users ORDER BY created_at ASC`
      )
    : { rows: [] };

  const caCols = new Set(
    (await v1Pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='cell_analyses'"))
      .rows.map(r => r.column_name)
  );
  const userIdExpr = caCols.has('user_id') ? 'user_id' : 'NULL::uuid AS user_id';
  const meanAreaExpr = caCols.has('mean_cell_area_px') ? 'mean_cell_area_px' : 'NULL::real AS mean_cell_area_px';
  const v1Analyses = await v1Pool.query(
    `SELECT id, ${userIdExpr}, created_at, model, device, cell_count, width, height, inference_seconds, foreground_percent, ${meanAreaExpr}
     FROM cell_analyses ORDER BY id ASC`
  );

  const client = await v2Pool.connect();
  let migratedUsers = 0;
  let legacyNoEmailUsers = 0;
  let migratedAnalyses = 0;

  try {
    await client.query('BEGIN');

    const userIdMap = new Map();

    for (const u of v1Users.rows) {
      const rawEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      const hasValidEmail = Boolean(rawEmail && EMAIL_RE.test(rawEmail));
      const eposta = hasValidEmail ? rawEmail : null;
      const epostaGecisGerekli = !hasValidEmail;
      if (epostaGecisGerekli) legacyNoEmailUsers++;

      const normUsername = u.username ? u.username.trim().toLowerCase() : null;
      const sistemYetkisi = u.role === 'admin' ? 'yonetici' : 'kullanici';

      // Çift admin/kullanıcı oluşmasını önle: mevcut V2 kaydını ID, kullanıcı adı veya e-posta ile eşleştir.
      const existing = await client.query(
        `SELECT id FROM kullanicilar
         WHERE id = $1
            OR ($2::text IS NOT NULL AND lower(kullanici_adi) = $2)
            OR ($3::text IS NOT NULL AND lower(eposta) = $3)
            OR ($4::text = 'yonetici' AND lower(coalesce(kullanici_adi, '')) = 'admin' AND ($2 = 'admin' OR $3 = 'admin@hastasesi.local'))
         LIMIT 1`,
        [u.id, normUsername, eposta, sistemYetkisi]
      );
      if (existing.rows[0]) {
        userIdMap.set(u.id, existing.rows[0].id);
        continue;
      }

      const { rowCount } = await client.query(
        `INSERT INTO kullanicilar
           (id, kullanici_adi, eposta, eski_kullanici_adi, eposta_gecis_gerekli, parola_ozeti, kullanici_turu,
            sistem_yetkisi, ad_soyad, profil_gorsel_url, aktif, olusturulma_tarihi)
         VALUES ($1,$2,$3,$4,$5,$6,'bagimsiz_kullanici',$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING`,
        [
          u.id,
          normUsername,
          eposta,
          u.username || null,
          epostaGecisGerekli,
          u.password_hash,
          sistemYetkisi,
          u.full_name || '',
          u.avatar_url || 'assets/nabiz/nabiz-fallback.png',
          u.is_active !== false,
          u.created_at,
        ]
      );
      userIdMap.set(u.id, u.id);
      migratedUsers += rowCount;
    }

    for (const a of v1Analyses.rows) {
      const targetUserId = a.user_id ? (userIdMap.get(a.user_id) || a.user_id) : null;
      // Kayıt bazlı idempotent kontrol: kullanıcı sahibi ve çıkarım süresi de eşleştirilir.
      const exists = await client.query(
        `SELECT 1 FROM hucre_analizleri
         WHERE olusturulma_tarihi = $1 AND model_adi = $2 AND cihaz = $3
           AND hucre_sayisi = $4 AND genislik = $5 AND yukseklik = $6
           AND kullanici_id IS NOT DISTINCT FROM $7
           AND cikarim_suresi_sn = $8
         LIMIT 1`,
        [a.created_at, a.model, a.device, a.cell_count, a.width, a.height, targetUserId, a.inference_seconds]
      );
      if (exists.rowCount > 0) continue;
      const { rowCount } = await client.query(
        `INSERT INTO hucre_analizleri
           (kullanici_id, olusturulma_tarihi, model_adi, cihaz, hucre_sayisi, genislik, yukseklik,
            cikarim_suresi_sn, on_plan_yuzdesi, ortalama_hucre_alani_px)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          targetUserId,
          a.created_at,
          a.model,
          a.device,
          a.cell_count,
          a.width,
          a.height,
          a.inference_seconds,
          a.foreground_percent,
          a.mean_cell_area_px ?? null,
        ]
      );
      migratedAnalyses += rowCount;
    }

    await client.query('COMMIT');
    console.log(`V1->V2 geçiş tamamlandı: ${migratedUsers} kullanıcı (${legacyNoEmailUsers} e-posta geçişi bekleyen), ${migratedAnalyses} analiz kaydı taşındı.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
} finally {
  await v1Pool.end();
  await v2Pool.end();
}
