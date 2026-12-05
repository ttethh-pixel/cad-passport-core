"""Exercise provider recovery without contacting a remote API or mutating a CAD document."""
import http.client
import io
from itertools import product
import json
import unittest
from urllib.error import HTTPError, URLError
from unittest.mock import Mock, patch
from uuid import UUID

from backend import ApiAgent


def json_reply(message, **metadata):
    reply = io.BytesIO(json.dumps({'choices':[{'message':message, **metadata}]}).encode())
    reply.headers = {'Content-Type':'application/json'}
    return reply


def event_stream(*chunks, done=False):
    data = ''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks)
    if done:
        data += 'data: [DONE]\n\n'
    reply = io.BytesIO(data.encode())
    reply.headers = {'Content-Type':'text/event-stream'}
    return reply


def http_failure(status, retry_after=None):
    headers={} if retry_after is None else {'Retry-After':retry_after}
    return HTTPError('https://example.com/v1',status,'injected response',headers,None)


def tool_reply(index, name, args):
    return json_reply({'role':'assistant','tool_calls':[
        {'id':f'call-{index}','function':{'name':name,'arguments':json.dumps(args)}},
    ]})


READ_CONTEXT=('tflex_get_context',{})
READ_MEASURE=('tflex_measure',{})
BLOCK=('tflex_run',{'id':'create_block','operation_id':str(UUID(int=1))})
CYLINDER=('tflex_run',{'id':'create_cylinder','operation_id':str(UUID(int=2))})
CUT=('tflex_run',{'id':'boolean','operation_id':str(UUID(int=3))})
HISTORIES={
    'initial':(),
    'after_context':(READ_CONTEXT,),
    'after_write':(BLOCK,),
    'after_measurement':(BLOCK,READ_MEASURE),
    'after_cut':(BLOCK,CYLINDER,CUT),
}


class ProviderRecoveryMatrix(unittest.TestCase):
    def setUp(self):
        self.events=[]
        self.cancelled=Mock()
        self.cancelled.is_set.return_value=False
        self.cancelled.wait.return_value=False
        self.bridge=Mock(tools=[
            {'name':name,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':name!='tflex_run'}}
            for name in ('tflex_get_context','tflex_measure','tflex_run')
        ],mode_instructions='',application_id='fixture',passport_only=False,save_only=False)
        self.bridge.call.return_value={'structuredContent':{'status':'succeeded'}}
        self.agent=ApiAgent({'url':'https://example.com/v1','model':'Qwen/Qwen3.8-Flash-Next'},
                            Mock(),Mock(),mcp=self.bridge,emit=self.events.append)

    def test_next_turn_preserves_completed_tool_results_after_a_failed_read(self):
        self.bridge.call.side_effect = [
            {'structuredContent':{'status':'succeeded'}},
            TimeoutError('interrupted read'),
            {'structuredContent':{'status':'succeeded'}},
        ]
        responses = [
            tool_reply(1,*BLOCK), tool_reply(2,*READ_MEASURE),
            tool_reply(3,*READ_CONTEXT), json_reply({'role':'assistant','content':'Готово'}),
        ]
        with patch('backend.urllib.request.urlopen',side_effect=responses) as provider:
            with self.assertRaisesRegex(RuntimeError,'Связь с MCP'):
                self.agent.run('Построй и проверь блок',[],self.cancelled)
            self.assertIs(self.agent.mcp,self.bridge)
            self.agent.run('Проверь то, что уже есть',[],self.cancelled)
        resumed = json.loads(provider.call_args_list[2].args[0].data)['messages']
        receipts = {row['tool_call_id']:json.loads(row['content']) for row in resumed if row['role']=='tool'}
        self.assertEqual(receipts['call-1']['status'],'succeeded')
        self.assertEqual(receipts['call-2']['status'],'interrupted')
        self.assertIn('Предыдущий ход прерван',resumed[-1]['content'][0]['text'])
        self.assertEqual([call.args[1]['name'] for call in self.bridge.call.call_args_list],
                         ['tflex_run','tflex_measure','tflex_get_context'])

    def test_stop_during_approval_discards_the_write_and_preserves_earlier_receipt(self):
        self.agent.settings['confirm_mutations'] = True
        def stop_during_approval(*_):
            self.cancelled.is_set.return_value = True
            return True
        self.agent.approve.side_effect = stop_during_approval
        with patch('backend.urllib.request.urlopen',side_effect=[
            tool_reply(1,*READ_CONTEXT), tool_reply(2,*BLOCK),
        ]) as provider:
            with self.assertRaisesRegex(RuntimeError,'остановлено до отправки'):
                self.agent.run('Построй блок',[],self.cancelled)
        self.assertEqual(provider.call_count,2)
        self.bridge.call.assert_called_once_with('tools/call',{'name':READ_CONTEXT[0],'arguments':{}})
        receipts = {m['tool_call_id']:m['content'] for m in self.agent.messages if m['role']=='tool'}
        self.assertEqual(json.loads(receipts['call-1'])['status'],'succeeded')
        self.assertIn('остановлено до отправки',receipts['call-2'])
        self.assertTrue(self.agent.needs_resume_context)

    def test_stop_during_provider_reply_does_not_add_late_tool_calls_to_history(self):
        def reply_after_stop(*_, **__):
            self.cancelled.is_set.return_value = True
            return tool_reply(1,*BLOCK)
        with patch('backend.urllib.request.urlopen',side_effect=reply_after_stop):
            with self.assertRaisesRegex(RuntimeError,'остановлено до обработки'):
                self.agent.run('Построй блок',[],self.cancelled)
        self.bridge.call.assert_not_called()
        self.assertFalse(any(m.get('tool_calls') for m in self.agent.messages))
        self.assertTrue(any(e['type']=='message_superseded' for e in self.events))

    def test_finished_stream_with_a_truncated_second_call_retries_before_any_dispatch(self):
        first = {'index':0,'id':'would-build','function':{
            'name':'tflex_run','arguments':json.dumps(BLOCK[1])}}
        second = {'index':1,'id':'truncated','function':{
            'name':'tflex_run','arguments':'{"id":'}}
        bad = event_stream({'choices':[{'delta':{'tool_calls':[first,second]},
                                      'finish_reason':'tool_calls'}]},done=True)
        good = tool_reply(3,'tflex_run',CYLINDER[1])
        final = json_reply({'role':'assistant','content':'Готово'})
        with patch('backend.urllib.request.urlopen',side_effect=[bad,good,final]) as provider:
            self.agent.run('Проверь задачу',[],self.cancelled)
        self.assertEqual(provider.call_args_list[0].args[0].data,provider.call_args_list[1].args[0].data)
        self.bridge.call.assert_called_once_with('tools/call',{'name':'tflex_run','arguments':CYLINDER[1]})

    @staticmethod
    def cut_stream():
        return event_stream(
            {'choices':[{'index':0,'delta':{'content':'Неоконченный ответ'}}]},
            {'choices':[{'index':0,'delta':{'tool_calls':[{'index':0,'id':'unfinished',
                'function':{'name':'tflex_run','arguments':'{"id":"create_block"}'}}]}}]},
        )

    def test_hundred_recoverable_injections_preserve_cad_history_and_do_not_duplicate_calls(self):
        cases={
            '429_default': lambda:http_failure(429),
            '429_immediate': lambda:http_failure(429,'0'),
            '429_delay': lambda:http_failure(429,'2'),
            '502': lambda:http_failure(502),
            '503': lambda:http_failure(503),
            '504': lambda:http_failure(504),
            'reset': lambda:ConnectionResetError('interrupted'),
            'timeout': lambda:URLError(TimeoutError('interrupted')),
            'truncated_http': lambda:http.client.IncompleteRead(b'data'),
            'unterminated_sse': self.cut_stream,
        }
        verified=0
        for ((fault,inject),(stage,previous),fault_count) in product(cases.items(),HISTORIES.items(),(1,2)):
            with self.subTest(fault=fault,stage=stage,fault_count=fault_count):
                self.setUp()
                inputs=[tool_reply(i,name,args) for i,(name,args) in enumerate(previous)]
                inputs.extend(inject() for _ in range(fault_count))
                inputs.append(json_reply({'role':'assistant','content':'Готово'}))
                with patch('backend.urllib.request.urlopen',side_effect=inputs) as provider:
                    _,answer=self.agent.run('Проверь задачу',[],self.cancelled)
                self.assertEqual(answer,'Готово')
                requests=[call.args[1] for call in self.bridge.call.call_args_list]
                self.assertEqual(requests,[{'name':name,'arguments':args} for name,args in previous])
                retried=[call.args[0].data for call in provider.call_args_list[len(previous):]]
                self.assertEqual(len(retried),fault_count+1)
                self.assertTrue(all(body==retried[0] for body in retried))
                if fault=='unterminated_sse':
                    self.assertEqual(sum(event['type']=='message_superseded' for event in self.events),fault_count)
                verified+=1
        self.assertEqual(verified,100)

    def test_permanent_or_unsafe_provider_replies_do_not_reach_cad(self):
        pending={'id':'must-not-run','function':{'name':'tflex_run','arguments':'{"id":"create_block"}'}}
        sse_pending={'index':0,**pending}
        def chunk(index):
            return {'index':index,'delta':{'tool_calls':[sse_pending]}}
        cases={
            'bad_request': lambda:http_failure(400),
            'unauthorized': lambda:http_failure(401),
            'forbidden': lambda:http_failure(403),
            'long_retry_after': lambda:http_failure(429,'60'),
            'invalid_retry_after': lambda:http_failure(429,'not a delay'),
            'length':lambda:json_reply({'role':'assistant','tool_calls':[pending]},finish_reason='length'),
            'filter':lambda:event_stream({'choices':[{**chunk(0),'finish_reason':'content_filter'}]},done=True),
            'multiple_choices':lambda:event_stream({'choices':[chunk(0),chunk(1)]},done=True),
        }
        for fault,inject in cases.items():
            with self.subTest(fault=fault):
                self.setUp()
                with patch('backend.urllib.request.urlopen',side_effect=[inject()]) as provider:
                    with self.assertRaises((HTTPError,ValueError)):
                        self.agent.run('Проверь задачу',[],self.cancelled)
                provider.assert_called_once()
                self.bridge.call.assert_not_called()

    def test_repeated_failures_stop_at_limit_and_stop_button_cancels_wait(self):
        for cancelled in (False,True):
            with self.subTest(cancelled=cancelled):
                self.setUp()
                self.cancelled.wait.return_value=cancelled
                with patch('backend.urllib.request.urlopen',side_effect=[self.cut_stream() for _ in range(3)]) as provider:
                    with self.assertRaises((RuntimeError,ValueError)):
                        self.agent.run('Проверь задачу',[],self.cancelled)
                self.assertEqual(provider.call_count,1 if cancelled else 3)
                self.bridge.call.assert_not_called()
