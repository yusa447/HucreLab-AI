export const isTissueRecord = r => /^CellViT/i.test(r?.model_adi || '');
const missing='Kayıtlı değil';
const num=(v,suffix='')=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?missing:Number(v).toLocaleString('tr-TR',{maximumFractionDigits:3})+suffix;
const percent=v=>num(v)===missing?missing:'%'+Number(v).toLocaleString('tr-TR',{maximumFractionDigits:2});
export function analysisMetrics(r,{includeClasses=true}={}) {
 const tissue=isTissueRecord(r);
 const rows=[
  [tissue?'Tahmini Çekirdek':'Tahmin Edilen Hücre',num(r.hucre_sayisi)],
  ['Çıkarım Süresi',num(r.cikarim_suresi_sn,' sn')],
  ['Çözünürlük',r.genislik>0&&r.yukseklik>0?`${r.genislik} × ${r.yukseklik} px`:missing],
  [tissue?'Çekirdek Kaplama Oranı':'Hücre Kaplama Alanı',percent(r.on_plan_yuzdesi)],
  ...(!tissue?[['Ortalama Hücre Alanı',num(r.ortalama_hucre_alani_px,' px²')]]:[]),
  ['Model',r.model_adi||missing],['Cihaz',r.cihaz||missing],
 ];
 if(tissue&&includeClasses){
  const counts=r.he_ozeti?.class_counts, total=r.he_ozeti?.classified_total;
  if(!counts||!Number.isFinite(total))rows.push(['Sınıf Dağılımı',missing]);
  else for(const [name,count] of Object.entries(counts)) rows.push([name,`${num(count)} · ${count}/${total} · ${total>0?'%'+(count/total*100).toLocaleString('tr-TR',{minimumFractionDigits:1,maximumFractionDigits:2}):'—'}`]);
 }
 return rows;
}
