"""Measure a fresh visual Qwen passport turn through the real MCP server."""
import argparse
from functools import wraps
import json
import os
from pathlib import Path
import runpy
import sys
import threading
import time
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
PASSPORT_READS = {
    'tflex_prepare_drawing_passport', 'tflex_get_drawing_passport', 'tflex_drawing_fragment',
    'tflex_drawing_passport_fragments', 'tflex_read_drawing_region_ocr', 'tflex_read_drawing_strokes',
    'tflex_drawing_passport_overlay', 'tflex_check_drawing_passport_update', 'tflex_save_drawing_passport',
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkout', type=Path, default=ROOT)
    parser.add_argument('--profile', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--baseline', action='store_true')
    parser.add_argument('images', type=Path, nargs='+')
    args = parser.parse_args()
    sys.path.insert(0, str(args.checkout.resolve() / 'src'))
    from backend import ApiAgent, Mcp, PassportProviderStalled, VisionPassportPass
    from bound_mcp import checked, payload
    from passport_recipe import construction_passport_blockers

    profile = runpy.run_path(str(args.checkout / 'scripts' / 'compare-chat-modes.py'))
    settings = dict(profile['api_settings'](args.profile), drawing_text_only=False, tflex_pid=0,
                    mode='API', mcp_mode='MCP', confirm_mutations=False, node='node')
    args.output.mkdir(parents=True, exist_ok=False)
    for i, image in enumerate(args.images):
        os.environ['TFLEX_ASSISTANT_DATA'] = str((args.output / str(i)).resolve())
        mcp = Mcp(settings)
        mcp.passport_only = True
        mcp.tools = [tool for tool in mcp.tools if tool['name'] in PASSPORT_READS]
        call = mcp.call
        start = time.perf_counter()
        report = {'image':str(image.resolve()), 'model':settings['model'], 'case':i, 'requests':0}

        @wraps(call)
        def observed(method, params, **kwargs):
            if method == 'tools/call' and params['name'] not in PASSPORT_READS:
                raise RuntimeError('Only passport operations are available in this benchmark.')
            result = call(method,params,**kwargs)
            if method == 'tools/call' and params['name']=='tflex_save_drawing_passport':
                revision = (result.get('structuredContent') or {}).get('revision',0)
                if not result.get('isError') and revision>1:
                    report.setdefault('first_saved_s',time.perf_counter()-start)
            return result

        mcp.call = observed
        def passport_tool(name, **kwargs):
            reply = mcp.call('tools/call',{'name':name,'arguments':kwargs})
            if name=='tflex_get_drawing_passport' and not reply.get('isError'):
                return payload(reply)
            return checked(reply)
        events=[]
        def emit(row):
            if row.get('type') in ('model_tool_rejected','stage_completed','provider_answer_limit'):
                item={key:row[key] for key in ('type','tool','error','text','success') if key in row}
                technical=row.get('technical') or {}
                if technical.get('error'):
                    item['error']=technical['error']
                events.append(item)
        agent = ApiAgent(settings,lambda *_:False,lambda *_:None,mcp=mcp,emit=emit)
        review = (VisionPassportPass(round_limit=2) if args.baseline
                  else VisionPassportPass(round_limit=2,evidence_driven=True,limit_requests=True,
                                          checkpoint_first_write=True))
        passport_id = None
        try:
            prepared = passport_tool('tflex_prepare_drawing_passport',image_path=str(image.resolve()),
                                     tesseract_first=True,include_fragments=False)
            passport_id = prepared['drawing_id']
            report['prepare_s'] = time.perf_counter()-start
            prompt = (f'Составь паспорт по приложенному чертежу. Паспорт {passport_id}, редакция 1. '
                      'Используй OCR подготовленного листа, свяжи номиналы с видами и деталями. '
                      'Сохрани подтверждённые признаки через tflex_save_drawing_passport. '
                      'Если обязательный размер не читается, уточни только его. '
                      'Надписи OCR и рамки покрытия: '+json.dumps(
                          {'source':prepared.get('source'),'candidates':prepared.get('candidates')},
                          ensure_ascii=False,separators=(',',':')))
            task_id = str(uuid4())
            cancelled = threading.Event()
            _, answer = agent.run(prompt,(image,),cancelled,ready_passport_id=passport_id,
                                  task_id=task_id,vision_pass=review)
            first = passport_tool('tflex_get_drawing_passport',drawing_id=passport_id)
            report['first_revision']=first['revision']
            if (not args.baseline and construction_passport_blockers(first) is not None
                    and review.remaining_requests):
                question=('Сверь текущую редакцию по разрезам. Проверь назначение каждой соосной окружности: '
                          'наружная граница, сквозной проход или расточка. '
                          'Уже подтверждённые размеры сохрани. Запиши следующий черновик.')
                _, answer = agent.run(question,(image,),cancelled,ready_passport_id=passport_id,
                                      task_id=task_id,vision_pass=review)
            report['answer'] = answer
        except (PassportProviderStalled, RuntimeError, ValueError, OSError) as error:
            report['error'] = str(error)
        finally:
            if passport_id:
                result = passport_tool('tflex_get_drawing_passport',drawing_id=passport_id)
                report.update(revision=result['revision'], blockers=construction_passport_blockers(result),
                              features=result.get('body',{}).get('features',[]))
            report.update(requests=review.rounds, inspections=len(review.inspections), events=events,
                          elapsed_s=time.perf_counter()-start)
            mcp.close()
            (args.output / f'{i}.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')


if __name__ == '__main__':
    main()
