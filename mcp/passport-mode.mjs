// Keep the original request separate from drawing text, filenames and OCR.
export function passportMode({passport_mode='auto',user_request=''}) {
  if(!['auto','fresh'].includes(passport_mode)||typeof user_request!=='string')throw Error('INVALID_PASSPORT_MODE');
  if(passport_mode==='fresh')return 'fresh';
  const text=user_request.toLowerCase().replaceAll('ё','е').replace(/\s+/gu,' ');
  if(/(?:с нуля|только по (?:этому |исходному )?(?:pdf|пдф)|from scratch)/u.test(text))return 'fresh';
  if(/(?:без|не используй|не брать|не бери|игнорируй|отключи)\s+(?:(?:готов\p{L}*|стар\p{L}*|существующ\p{L}*|локальн\p{L}*)\s+)?(?:паспорт|библиотек|cad-packages|баз[уы])/u.test(text))return 'fresh';
  if(/\b(?:create|make|generate|prepare|rebuild|write)\b.{0,60}\bpassport\b|\bpassport\b.{0,40}\bfrom scratch\b/u.test(text))return 'fresh';
  const verb='(?:состав|постро|созда|создай|сдела|подготов|сформир|собер|собра|сгенер|разработ|оформ|заполн|подготавл|напиш|написа|разбер)\\p{L}*';
  const make=new RegExp('(?:^|[^\\p{L}])'+verb+'(?:\\s+(?:мне|сам|сама|сначала|своими силами|пожалуйста|заново|для детали|по (?:этому )?чертежу|только|именно|технический|полный|новый|подробный|свой|самостоятельно|с нуля|этой детали))*\\s+(?:(?:3d[- ]?)?(?:модель|деталь)\\s*(?:и|\\+|а также)\\s*)?паспорт(?!\\p{L})','u');
  for(const clause of text.split(/[;.!?]/u)){
    if(!/паспорт/u.test(clause))continue;
    const words=clause.replace(new RegExp('(?:^|\\s)не\\s+(?:(?:надо|нужно|следует)\\s+)?'+verb+'\\s+паспорт(?!\\p{L})','gu'),' ');
    if(make.test(words)||/^(?:нужен |нужны )?(?:паспорт (?:и|\+) модель|модель (?:и|\+) паспорт)/u.test(words.trim())||/(?:новый|свой|собственный)\s+паспорт(?!\p{L})|паспорт\s+(?:заново|с нуля|самостоятельно)|паспорт\s+(?:составь|создай|построй|подготовь|сделай|сформируй)/u.test(words))return 'fresh';
  }
  return 'auto';
}
