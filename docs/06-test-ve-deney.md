# Test ve deneyler
experiments/baseline/ içinde CPU ve RTX 3050 gerçek JSON raporları ile resmi örnek #9 test kodu.
520×704; gerçek 125, her ikisi 123; CPU 12.046 s, RTX 2.137 s; GPU ayrılmış bellek 548 MiB. Dice ~0.96, AP@0.50 0.9375. Tek örnektir; ön eğitim çakışması ve bağımsız test başarısı doğrulanmadı.
Web örnek önizlemesinin RGB girdisi farklıdır, sonuçları önceki float benchmark ile eşitleme. V2 için hasta/örnek bazlı ayrım, aynı test split, AP@0.50/0.75, Dice, sayım hatası, latency ve VRAM. Modelin değiştirilmiş ağırlıklarının lisansını kontrol et.
