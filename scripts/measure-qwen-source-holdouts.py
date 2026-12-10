"""Run the numeric and bilingual holdouts on the same Qwen API profile."""
import argparse
import base64
import json
import math
from pathlib import Path
import runpy
import sys
import time
from urllib.request import Request, urlopen

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))


def matches(expected,actual):
    if isinstance(expected,dict):
        return isinstance(actual,dict) and all(matches(value,actual.get(key)) for key,value in expected.items())
    if isinstance(expected,list):
        return isinstance(actual,list) and len(expected)==len(actual) and all(map(matches,expected,actual))
    return type(actual) in (int,float) and math.isclose(actual,expected,rel_tol=1e-4,abs_tol=1e-4)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path)
    parser.add_argument('sources',type=Path)
    parser.add_argument('profile',type=Path)
    parser.add_argument('output',type=Path)
    options=parser.parse_args()
    manifest=json.loads(options.manifest.read_text(encoding='utf-8'))
    settings=runpy.run_path(str(ROOT/'scripts'/'compare-chat-modes.py'))['api_settings'](options.profile)
    from backend import completion_endpoint
    endpoint=completion_endpoint(settings)
    headers={'Content-Type':'application/json'}
    if settings['api_key']:
        headers['Authorization']='Bearer '+settings['api_key']

    def sample(identifier,parts,expected):
        started=time.perf_counter()
        result={'case':identifier,'expected':expected}
        try:
            body={'model':settings['model'],'messages':[{'role':'user','content':parts}],'temperature':0,
                  'max_tokens':512,'chat_template_kwargs':{'enable_thinking':False}}
            with urlopen(Request(endpoint,data=json.dumps(body).encode(),headers=headers),timeout=90) as response:
                message=json.load(response)['choices'][0]['message']['content'].strip()
            if message.startswith('```'):
                message=message.split('\n',1)[1].rsplit('```',1)[0]
            actual=json.loads(message)
            result.update(actual=actual,passed=matches(expected,actual))
        except (OSError,ValueError,KeyError,IndexError) as error:
            result.update(error=str(error),passed=False)
        return dict(result,elapsed_s=time.perf_counter()-started)

    results=[]
    for row in manifest['benchcad']['cases']:
        data=base64.b64encode((options.sources/f"qa-{row['source_row']}.png").read_bytes()).decode()
        question='Read the rendered part. Return only one JSON number, or null if not inferable. '+row['question']
        results.append(sample(row['id'],[{'type':'text','text':question},
            {'type':'image_url','image_url':{'url':'data:image/png;base64,'+data}}],row['answer']))
    t2=json.loads((options.sources/'textcad-t2.json').read_bytes())
    by_id={row['uid']:row['prompt'] for row in t2}
    for row in manifest['textcad_bench']['cases']:
        keys=', '.join(row['expected'])
        hint='Извлеки размеры в исходных единицах. Верни только объект JSON с полями '+keys+'. '
        for language,prompt in [('en',by_id[row['id']]),('ru',row['prompt_ru'])]:
            results.append(sample(row['id']+'/'+language,[{'type':'text','text':hint+prompt}],row['expected']))
    with options.output.open('x',encoding='utf-8') as report:
        json.dump({'model':settings['model'],'results':results},report,indent=2,ensure_ascii=False)
        report.write('\n')


if __name__=='__main__':
    main()
