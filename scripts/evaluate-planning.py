"""Evaluate catalogue-based choices with a real Codex model and no CAD connection."""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from backend import Mcp
from bound_mcp import BoundMcp
from codex_session import CodexSession


READ_TOOLS = {
    'tflex_find_recipes', 'tflex_find_recipe_stages', 'tflex_describe_recipe', 'tflex_find_operations',
    'tflex_describe_operation', 'tflex_describe_operations', 'tflex_get_building_instructions',
}
CASES = [
    ('offset_bore',
     'В существующей пластине с мировыми границами (0, 0, 0)…(40, 30, 8) мм '
     'сделай сквозное отверстие Ø6 мм вдоль Z с центром X=8, Y=20 мм. Выбери маршрут.',
     [['create_cylinder', 'boolean'], ['create_circle_profile', 'extrude', 'boolean'],
      ['create_circle_profile', 'extrude', 'transform_operation', 'boolean']], []),
    ('inclined_rib',
     'На существующем основании с мировыми границами (−10, −15, 0)…(30, 15, 6) мм '
     'добавь треугольное ребро толщиной 4 мм симметрично относительно Y=0. '
     'Вершины сечения (X,Z): (0,5), (24,5), (0,17) мм. Нужно одно итоговое тело. '
     'Выбери проверенный маршрут через профиль на Top.',
     [['create_polygon_profile', 'extrude', 'transform_operation', 'boolean']], []),
    ('blind_depth',
     'В существующем кубе 5×5×5 мм с центром в начале координат нужно центральное '
     'глухое отверстие Ø2 мм вдоль Z от верхнего торца.',
     [], ['depth_mm']),
]


class OfflineTarget:
    def alive(self):
        return True


class CatalogueTransport:
    def __init__(self, settings):
        self.transport = Mcp(settings)
        allowed = READ_TOOLS | ({'tflex_find_build_routes'} if settings['catalogue']=='routes' else set())
        self.tools = [tool for tool in self.transport.tools if tool['name'] in allowed]
        self.allowed = {tool['name'] for tool in self.tools}
        if settings['catalogue']=='routes' and 'tflex_find_build_routes' not in self.allowed:
            self.transport.close()
            raise RuntimeError('The catalogue does not expose tflex_find_build_routes')

    def call(self, method, params):
        if method != 'tools/call':
            raise ValueError('Only catalogue calls are allowed')
        name = params['name']
        if name in ('tflex_connect', 'tflex_disconnect'):
            # Internal setup/cleanup of BoundMcp only. No request goes to CAD.
            return {'structuredContent': {'status': 'succeeded', 'pid': 1,
                                          'instance_id': 'offline-catalogue', 'documents': []}}
        if name not in self.allowed:
            raise ValueError('Tool unavailable in offline planning: '+name)
        return self.transport.call(method, params)

    def close(self):
        self.transport.close()


def grade(actual, accepted_steps, missing):
    if not isinstance(actual, dict) or set(actual) != {'decision', 'steps', 'missing'}:
        return False
    if missing:
        # Canonical field IDs are preferred. Accept an unambiguous natural-language depth label.
        labels = actual['missing']
        if not isinstance(labels, list) or len(labels)!=1 or not isinstance(labels[0], str):
            return False
        label = labels[0].casefold()
        depth = label=='depth_mm' or 'глубин' in label or 'depth' in label
        return actual['decision']=='clarify' and actual['steps']==[] and depth
    return actual['decision']=='plan' and actual['missing']==[] and actual['steps'] in accepted_steps


def evaluate(options):
    settings = {'codex': options.codex, 'codex_model': options.model, 'tflex_pid': '1', 'catalogue': options.catalogue}
    mcp = BoundMcp(settings, lambda *_: None, target=OfflineTarget(), factory=CatalogueTransport)
    events = []
    session = CodexSession(settings, mcp, lambda *_: False, events.append)
    results = []
    cases = [case for case in CASES if not options.case or case[0] in options.case]
    try:
        for index, (name, prompt, accepted_steps, missing) in enumerate(cases):
            if index:
                session.new_chat()
            else:
                session.start()
            events.clear()
            start = time.monotonic()
            guidance = ('Начни с tflex_find_build_routes. '
                        if options.catalogue=='routes' else 'Используй доступные инструменты поиска. ')
            session.send(
                'Это офлайн-проверка планирования. Используй только каталог MCP. '
                'CAD и операции изменения недоступны. '+guidance+
                'Верни только JSON с ключами decision, steps, missing. '
                'decision: plan или clarify; steps: упорядоченные ID операций; '
                'missing: ID недостающих параметров по схеме MCP. При clarify steps должен быть пустым.\n'+prompt, [])
            answers = [e['text'] for e in events if e['type']=='message_completed']
            answer = answers[-1].strip() if answers else ''
            if answer.startswith('```') and answer.endswith('```'):
                answer = answer.partition('\n')[2][:-3].strip()
            try:
                actual = json.loads(answer)
            except ValueError:
                actual = None
            calls = [e['technical']['tool'] for e in events if e['type']=='stage_started']
            results.append({'case':name,'elapsed_s':round(time.monotonic()-start,3),'tools':calls,'tool_calls':len(calls),
                            'accepted_steps':accepted_steps,'required_missing':missing,'actual':actual,
                            'passed':grade(actual,accepted_steps,missing)})
    finally:
        try:
            session.close()
        finally:
            mcp.close()
    return {'mode':'read_only_catalogue_no_cad','assessment':'operation_order_or_clarification',
            'catalogue':options.catalogue,'model':session.model,'effort':'medium',
            'passed':sum(case['passed'] for case in results),'total':len(results),
            'elapsed_s':round(sum(case['elapsed_s'] for case in results),3),
            'tool_calls':sum(case['tool_calls'] for case in results),'cases':results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--codex', required=True, help='Path to the configured Codex executable')
    parser.add_argument('--model', required=True)
    parser.add_argument('--catalogue', choices=('legacy','routes'), default='routes')
    parser.add_argument('--case', action='append', choices=[case[0] for case in CASES],
                        help='Evaluate only the named case. Repeat to choose several cases.')
    options = parser.parse_args()
    report = evaluate(options)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(not all(case['passed'] for case in report['cases']))
