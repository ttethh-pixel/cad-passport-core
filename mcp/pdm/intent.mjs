import {passportMode} from '../passport-mode.mjs';

export function intent(a){
  const request=(a.user_request??'').toLowerCase().replaceAll('ё','е').replace(/\s+/gu,' ').trim();
  const mode=passportMode(a);
  const explicit=a.build_mode??'auto';
  if(!['auto','operations','fresh'].includes(explicit))throw Error('INVALID_BUILD_MODE');
  const noStep=/(?:без\s+(?:импорта\s+)?|не\s+(?:импортируй|используй|использовать|подгружай)\s+)(?:\.?ste?p|степ)(?!\p{L})|только (?:по )?операци|по операциям (?:из )?паспорт/u.test(request);
  const operations=explicit==='operations'||noStep||/параметрич|с деревом|без импорта/.test(request);
  const fresh=explicit==='fresh'||mode==='fresh';
  const requested=a.source_policy??'auto';
  if(!['auto','fresh','benchmark','recovery_fresh'].includes(requested))throw Error('INVALID_SOURCE_POLICY');
  const policy=process.env.TFLEX_PDM_BENCHMARK==='1'?'benchmark':requested==='auto'?(fresh?'fresh':'auto'):requested;
  const only=/только (?:по |из )?(?:готов|сохран)|исключительно по готов/.test(request);
  const conflict=policy!=='auto'&&(only||/(?:построй|строить) по (?:готов|сохран)/.test(request));
  const assembly=/сборк|сборочн|общий вид|состав изделия|спецификаци|комплектност/.test(request);
  const report=/не (?:надо |нужно )?(?:стро|постр|созда|измен|собир|встав|включ)|без построения|только (?:покажи|паспорт|отч[её]т)|^(?:покажи|провер|распознай|найди|что |можно ли|как |какие )/.test(request);
  const build=!report&&!request.includes('?')&&/(?:^|[\s,])(?:постро(?:й|ить)|восстанови(?:ть)?|созда(?:й|ть)|сдела(?:й|ть)|импортируй|выстрой|строй|build)(?:$|[\s,!.])/.test(request);
  const importStep=policy==='auto'&&!operations&&!report&&!request.includes('?')&&
    !/(?:не\s+импорт|постро|строй|создай|build)/u.test(request)&&
    /(?:^|[\s,])(?:импортируй|импортировать|import)\s+(?:(?:готов\p{L}*|модель|файл|из|этот)\s+)*(?:\.?ste?p|степ)(?!\p{L})/u.test(request);
  const action=report?'report':/открой|открыть/.test(request)?'open':build||importStep?'build':/собери|собрать/.test(request)?'assemble':'report';
  const buildMode=policy!=='auto'?'fresh':operations?'operations':'auto';
  const edit=/\b(?:edit|modify|rebuild)\b|перестро|измени|увелич|уменьш|исправь|перенеси|отредактируй/u.test(request);
  const presentation=/режим(?:е)?\s+показа|demonstration mode/u.test(request);
  return {policy,buildMode,action,assembly,only,conflict,importStep,parametric:operations,edit,presentation,
    trial:/проверочн|экспериментальн|пробн/.test(request),pdfOnly:/только по (?:этому |исходному )?(?:pdf|пдф)/.test(request)};
}
