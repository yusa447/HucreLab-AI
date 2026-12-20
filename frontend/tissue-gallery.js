// Pure adapters keep the existing BBBC gallery/card renderer intact.
export const TISSUE_DATASETS = new Set(['pannuke', 'monuseg', 'cmu']);
export function tissueSample(sample) {
  return { ...sample, is_he: true, filename: sample.original_sample_id || sample.sample_id,
    ref_filename: sample.has_reference ? 'inst_mask.png · Çekirdek kimlik referansı' : '',
    context_label: sample.tissue || 'H&E doku', bit_depth: 8, mode: 'RGB', bytes: 0,
    split: sample.fold ? `fold${sample.fold}` : 'yerel',
    license: sample.dataset_id === 'cmu' ? 'OpenSlide test arşivi' : 'CC BY-NC-SA 4.0',
    urls: { ...sample.urls, thumb: sample.urls.image, preview: sample.urls.image, original: sample.urls.image,
      download: sample.urls.image, ref_preview: sample.has_reference ? sample.urls.reference : null } };
}
export function pageTissueSamples(samples, { query = '', page = 1, pageSize = 12 } = {}) {
  const q = query.toLocaleLowerCase('tr-TR');
  const filtered = samples.filter(s => `${s.filename} ${s.sample_id} ${s.context_label}`.toLocaleLowerCase('tr-TR').includes(q));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const actualPage = Math.min(totalPages, Math.max(1, page));
  return { data: filtered.slice((actualPage - 1) * pageSize, actualPage * pageSize), meta: { total: filtered.length, page: actualPage, pageSize, totalPages } };
}
