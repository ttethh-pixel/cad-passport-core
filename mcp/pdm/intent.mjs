import {passportMode} from '../passport-mode.mjs';

export function intent(a){
  const request=(a.user_request??'').toLowerCase().replaceAll('ё','е').replace(/\s+/gu,' ').trim();
  const mode=passportMode(a);
  const requested=a.source_policy??'auto';
  if(!['auto','fresh','benchmark','recovery_fresh'].includes(requested))throw Error('INVALID_SOURCE_POLICY');
  const policy=process.env.TFLEX_PDM_BENCHMARK==='1'?'benchmark':requested==='auto'?mode:requested;
  const only=/только (?:по |из )?(?:готов|сохран)|исключительно по готов/.test(request);
  const conflict=policy!=='auto'&&(only||/(?:построй|строить) по (?:готов|сохран)/.test(request));
  const assembly=/сборк|сборочн|общий вид|состав изделия|спецификаци|комплектност/.test(request);
  const report=/не (?:надо |нужно )?(?:стро|постр|созда|измен|собир|встав|включ)|без построения|только (?:покажи|паспорт|отч[её]т)|^(?:покажи|провер|распознай|найди|что |можно ли|как |какие )/.test(request);
  const build=!report&&!request.includes('?')&&/(?:^|[\s,])(?:постро(?:й|ить)|восстанови(?:ть)?|созда(?:й|ть)|сдела(?:й|ть)|импортируй|выстрой|строй|build)(?:$|[\s,!.])/.test(request);
  const action=report?'report':/открой|открыть/.test(request)?'open':build?'build':/собери|собрать/.test(request)?'assemble':'report';
  return {policy,action,assembly,only,conflict,parametric:/параметрич|с деревом|без импорта/.test(request),
    trial:/проверочн|экспериментальн|пробн/.test(request),pdfOnly:/только по (?:этому |исходному )?(?:pdf|пдф)/.test(request)};
}
