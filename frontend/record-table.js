import { isTissueRecord, analysisMetrics } from './analysis-record.js';
import {buildTableCsvBlob,buildTableXlsxBlob} from './export-utils.js';
export const matchesType=(r,type)=>type==='tissue'?isTissueRecord(r):type==='cell'?!isTissueRecord(r):true;
export const datasetSample=r=>[r.veri_seti_kodu,r.ornek_kimligi].filter(v=>typeof v==='string'&&v.trim()).join(' / ')||'Kayıtlı değil';
const classes=['Neoplastic','Inflammatory','Connective','Dead','Epithelial'];
const missing='Kayıtlı değil';
export function classRows(r) {
 const counts=r.he_ozeti?.class_counts,total=r.he_ozeti?.classified_total;
 if(!counts||!Number.isFinite(total))return null;
 return Object.entries(counts).map(([name,count])=>[name,count,`${count}/${total}`,total>0?count/total*100:null]);
}
export function renderClassTable(container,r) {
 if(!isTissueRecord(r))return;
 const heading=document.createElement('h3');heading.textContent='Sınıf Dağılımı';container.append(heading);
 const rows=classRows(r);if(!rows){const p=document.createElement('p');p.textContent=missing;container.append(p);return;}
 const wrap=document.createElement('div');wrap.className='cell-table-wrap';const table=document.createElement('table');table.className='cell-table';
 const thead=document.createElement('thead'),tr=document.createElement('tr');for(const label of ['Sınıf','Adet','Pay','Yüzde']){const th=document.createElement('th');th.textContent=label;tr.append(th);}thead.append(tr);table.append(thead);
 const body=document.createElement('tbody');for(const row of rows){const tr=document.createElement('tr');for(const [i,value]of row.entries()){const td=document.createElement('td');td.textContent=i===3?(value===null?'—':'%'+value.toLocaleString('tr-TR',{maximumFractionDigits:2,minimumFractionDigits:1})):String(value);tr.append(td);}body.append(tr);}table.append(body);wrap.append(table);container.append(wrap);
}
export function renderRecordDetail(container,r) {
 container.replaceChildren();const title=document.createElement('h3');title.textContent=`Analiz #${r.id}`;container.append(title);
 const dl=document.createElement('dl');dl.className='hist-detail-grid';
 for(const [label,value] of [['Veri Seti / Örnek',datasetSample(r)],...analysisMetrics(r,{includeClasses:false})]){const box=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;box.append(dt,dd);dl.append(box);}container.append(dl);renderClassTable(container,r);container.hidden=false;
}
const number=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?{type:'str',value:missing}:{type:'num',value:Number(v)};
export function recordExportTable(records,type='all',{admin=false}={}) {
 const countLabel=type==='tissue'?'Tahmini Çekirdek':type==='cell'?'Hücre Sayısı':'Tahmini Hücre / Çekirdek';
 const areaLabel=type==='tissue'?'Çekirdek Kaplama Oranı (%)':type==='cell'?'Hücre Kaplama Oranı (%)':'Hücre / Çekirdek Kaplama Oranı (%)';
 const headers=['Analiz ID','Analiz Türü','Analiz Tarihi',...(admin?['Kullanıcı']:[]),'Analiz Adı','Model','Cihaz','Veri Seti','Örnek',countLabel,areaLabel,'Çıkarım Süresi (sn)','Genişlik (px)','Yükseklik (px)',...(type!=='tissue'?['Ortalama Hücre Alanı (px²)']:[]),'Araştırmacı Notları','Sınıflandırılmış Çekirdek Paydası','Arka Plan Adedi',...classes.flatMap(c=>[c+' Adet',c+' Pay',c+' Yüzde (%)'])];
 const rows=records.filter(r=>matchesType(r,type)).map(r=>{
  const he=isTissueRecord(r);const counts=r.he_ozeti?.class_counts,total=r.he_ozeti?.classified_total;
  return [number(r.id),he?'Doku':'Hücre',r.olusturulma_tarihi||missing,...(admin?[r.kullanici_adi||r.eposta||missing]:[]),r.analiz_adi||missing,r.model_adi||missing,r.cihaz||missing,r.veri_seti_kodu||missing,r.ornek_kimligi||missing,number(r.hucre_sayisi),number(r.on_plan_yuzdesi),number(r.cikarim_suresi_sn),number(r.genislik),number(r.yukseklik),...(type!=='tissue'?[he?missing:number(r.ortalama_hucre_alani_px)]:[]),r.arastirmaci_notlari||'',he?number(total):missing,he?number(r.he_ozeti?.background_pred_count):missing,...classes.flatMap(c=>!he||!counts||!Number.isFinite(total)||!Number.isFinite(counts[c])?[missing,missing,missing]:[number(counts[c]),`${counts[c]}/${total}`,total>0?number(counts[c]/total*100):'—'])];
 });return{headers,rows};
}
export function recordExportBlob(records,type,format,options) {
 const {headers,rows}=recordExportTable(records,type,options);
 return format==='xlsx'?buildTableXlsxBlob('Analizler',headers,rows):buildTableCsvBlob(headers,rows);
}
