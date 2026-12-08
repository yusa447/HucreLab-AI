-- Sabit örnek kimlikleri; tekrar çalıştırma hiçbir mevcut kaydı güncellemez/silmez.
INSERT INTO hospitals(id, name) VALUES
  (1, 'Örnek Deniz Hastanesi'), (2, 'Örnek Çınar Hastanesi') ON CONFLICT DO NOTHING;
INSERT INTO branches(id, name) VALUES
  (1, 'Dahiliye'), (2, 'Kardiyoloji'), (3, 'Dermatoloji') ON CONFLICT DO NOTHING;
INSERT INTO hospital_branches(hospital_id, branch_id)
  SELECT h, b FROM generate_series(1, 2) h CROSS JOIN generate_series(1, 3) b
  ON CONFLICT DO NOTHING;
INSERT INTO doctors(id, hospital_id, branch_id, name) VALUES
  (1, 1, 1, 'Dr. Deniz Örnek'), (2, 1, 2, 'Dr. Ekin Örnek'), (3, 1, 3, 'Dr. Duru Örnek'),
  (4, 2, 1, 'Dr. Çınar Örnek'), (5, 2, 2, 'Dr. Ilgın Örnek'), (6, 2, 3, 'Dr. Umut Örnek')
  ON CONFLICT DO NOTHING;
INSERT INTO visits(seed_key, doctor_id, visit_date, d1, d2, d3, waiting_minutes, wayfinding, cleanliness, queue_visible)
SELECT 'demo-visit-' || d || '-' || age, d,
  (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date - age,
  5, 4, CASE WHEN age=7 THEN NULL ELSE 3 END,
  CASE WHEN age=7 THEN 0 ELSE 20 END, 4, 3, age=7
FROM generate_series(1, 6) d CROSS JOIN (VALUES (7), (45)) AS ages(age)
ON CONFLICT (seed_key) DO NOTHING;
-- Uygulanamayan yanıtlar ve 0 dakikayı ayırt eden ilave örnek.
INSERT INTO visits(seed_key, doctor_id, visit_date, d1, d2, d3, waiting_minutes, wayfinding, cleanliness, queue_visible)
VALUES ('demo-visit-null', 1, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date - 3,
  NULL, NULL, NULL, NULL, NULL, NULL, NULL) ON CONFLICT (seed_key) DO NOTHING;
INSERT INTO reports(seed_key, tracking_number, hospital_id, branch_id, category, title, description)
VALUES ('demo-report-1', 'HS-DEMO-0001', 1, 1, 'yonlendirme',
  'Örnek yönlendirme bildirimi', 'Tamamen hayalî demo kaydı: poliklinik yönlendirme tabelası eksikti.')
ON CONFLICT DO NOTHING;
INSERT INTO report_events(report_id, status, explanation, created_at)
SELECT id, 'alindi', 'Bildirim alındı.', created_at FROM reports WHERE seed_key='demo-report-1'
ON CONFLICT (report_id, status) DO NOTHING;
