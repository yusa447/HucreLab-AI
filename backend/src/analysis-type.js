export function analysisType(value) {
  const type=String(value || 'all');
  return ['all','cell','tissue'].includes(type) ? type : null;
}
// Alias is a fixed source-code argument, never request input.
export function analysisTypeSql(type, alias='') {
  const tissue=`lower(coalesce(${alias}model_adi, '')) LIKE 'cellvit%'`;
  return type==='tissue'?tissue:type==='cell'?`NOT (${tissue})`:'TRUE';
}
