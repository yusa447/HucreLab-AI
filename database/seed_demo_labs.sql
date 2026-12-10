-- HücreLab AI V2.0 — Kurmaca eğitim/araştırma laboratuvarı örnekleri (gerçek hasta/kişi verisi değildir).
-- Tekrar çalıştırmada mevcut kayıtlar korunur.
INSERT INTO arastirma_laboratuvarlari (id, ad, ornek_sayisi, kurulus_tarihi, gorsel_url, adres, telefon, aciklama)
VALUES
  (1, 'HücreLab Optik Mikroskopi Lab (Örnek)', 125, '2024-03-15', 'assets/cell/example.webp',
   'Örnek Kampüs, Biyomedikal Bina Kat:2, No:204, İstanbul', '0212 000 01 01',
   'CellposeDINO ViT-B temel segmentasyon ve hücre sayımı eğitim birimi.'),
  (2, 'Hücre Morfoloji Eğitim Birimi (Örnek)', 84, '2025-01-10', 'assets/cell/example.webp',
   'Örnek Teknoloji Yerleşkesi, Laboratuvar Blok B-12, Ankara', '0312 000 02 02',
   '2D mikroskop görüntüleri üzerinde piksel alanı ve kaplama oranı inceleme birimi.'),
  (3, 'Yapay Zekâ Görüntüleme Atölyesi (Örnek)', 42, '2025-09-01', 'assets/nabiz/nabiz-fallback.png',
   'Örnek Mühendislik Fakültesi, Araştırma Merkezi D-08, İzmir', '0232 000 03 03',
   'RTX 3050 4 GB VRAM üzerinde yerel derin öğrenme çıkarım (inference) test birimi.')
ON CONFLICT (id) DO NOTHING;
