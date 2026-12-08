const communication = ['Hiç katılmıyorum', 'Katılmıyorum', 'Ne katılıyorum ne katılmıyorum', 'Katılıyorum', 'Tamamen katılıyorum'];
const scale = labels => [...labels.map((label, index) => ({ value: index + 1, label, score: index + 1 })), { value: null, label: 'Değerlendiremiyorum' }];
export const questions = [
  { key: 'd1', title: 'Doktor anlatmak istediklerimi dikkatle dinledi.', options: scale(communication) },
  { key: 'd2', title: 'Doktorun muayeneyle ilgili açıklamalarını anlayabildim.', options: scale(communication) },
  { key: 'd3', title: 'Muayene sonrasında ne yapacağım bana açıkça anlatıldı.', options: scale(communication) },
  { key: 'waitingMinutes', title: 'Planlanan randevu saatinizden kaç dakika sonra muayeneye alındınız?' },
  { key: 'wayfinding', title: 'Polikliniği bulmak ne kadar kolaydı?', options: scale(['Çok zor', 'Zor', 'Orta', 'Kolay', 'Çok kolay']) },
  { key: 'cleanliness', title: 'Poliklinik bekleme alanının temizliğini nasıl buldunuz?', options: scale(['Çok kötü', 'Kötü', 'Orta', 'İyi', 'Çok iyi']) },
  { key: 'queueVisible', title: 'Sıranızı ekrandan takip edebildiniz mi?', options: [{ value: true, label: 'Evet' }, { value: false, label: 'Hayır' }, { value: null, label: 'Kullanmadım' }] },
];

// Soru geçişleri kayıt işleminden ayrıdır. Yalnızca yedinci cevap bir gönderim hazırlar.
export class EvaluationFlow {
  constructor(submissionId = crypto.randomUUID()) {
    this.submissionId = submissionId;
    this.stage = 'visit';
    this.index = 0;
    this.answers = {};
    this.pending = null;
    this.result = null;
    this.error = null;
  }
  begin(visit) {
    if (this.stage !== 'visit') return false;
    this.visit = { ...visit };
    this.stage = 'questions';
    this.index = 0;
    return true;
  }
  answer(value) {
    if (this.stage !== 'questions') return false;
    const question = questions[this.index];
    const valid = question.options ? question.options.some(option => option.value === value) :
      value === null || (Number.isInteger(value) && value >= 0 && value <= 2147483647);
    if (!valid) throw new Error('Geçerli bir yanıt seçin. Bekleme için negatif olmayan tam dakika girin.');
    this.answers[question.key] = value;
    if (this.index < questions.length - 1) this.index++;
    else {
      this.pending = Object.freeze({ ...this.visit, ...this.answers, submissionId: this.submissionId });
      this.stage = 'ready';
    }
    return true;
  }
  back() {
    if (this.stage !== 'questions') return false;
    if (this.index > 0) this.index--;
    else this.stage = 'visit';
    return true;
  }
  async save(send) {
    if (!['ready', 'error'].includes(this.stage)) return false;
    this.stage = 'saving';
    this.error = null;
    try {
      const result = await send(this.pending);
      if (result?.visit?.id !== this.submissionId || !result.profile || !result.services) throw new Error('Kayıt yanıtı doğrulanamadı. Aynı değerlendirmeyi tekrar deneyin.');
      this.result = result;
      this.stage = 'report';
      return true;
    } catch (error) {
      this.error = error;
      this.stage = 'error';
      return false;
    }
  }
}
