"""Local, portable diagnostic bundles for assistant tasks and out-of-task calls."""
import base64
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import threading
import time
import uuid


PRIVATE_KEYS = {
    'apikey', 'authorization', 'protectedkey', 'password', 'secret',
    'token', 'accesstoken', 'refreshtoken', 'idtoken', 'sessiontoken',
    'reasoning', 'reasoningcontent', 'encryptedcontent', 'rawreasoning', 'thinking', 'headers',
}
CREDENTIAL = re.compile(
    r'(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]+|'
    r'\b(sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,})\b'
)
DATA_URL = re.compile(r'data:[^;\s]+;base64,[A-Za-z0-9+/=_-]+')
IMAGE_EXTENSIONS = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp'}
INPUT_EXTENSIONS = {'.jpg': '.jpg', '.jpeg': '.jpg', '.png': '.png', '.webp': '.webp'}


def sanitize(value, secrets=()):
    if isinstance(value, dict):
        return {key: sanitize(item, secrets) for key, item in value.items()
                if re.sub('[^a-z]', '', key.lower()) not in PRIVATE_KEYS}
    if isinstance(value, (tuple, list)):
        return [sanitize(item, secrets) for item in value]
    if isinstance(value, str):
        for secret in secrets:
            if secret:
                value = value.replace(secret, '[скрыто]')
        value = CREDENTIAL.sub(lambda match: (match[1] or '') + '[скрыто]', value)
        return DATA_URL.sub('[изображение]', value)
    return value


def records(path):
    try:
        with path.open(encoding='utf-8-sig') as source:
            for line in source:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict):
                    yield row
    except FileNotFoundError:
        return


def document_file(document):
    path = document.get('path')
    title = document.get('file_name') or document.get('title')
    if isinstance(path, str) and PureWindowsPath(path).suffix.lower() == '.grb':
        return path
    if isinstance(title, str) and PureWindowsPath(title).suffix.lower() == '.grb':
        file = PureWindowsPath(title)
        if file.is_absolute():
            return title
        if path and PureWindowsPath(path).is_absolute():
            return str(PureWindowsPath(path) / file)
    return None


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds')


class TaskJournal:
    def __init__(self, root, task_id, *, api_key='', extended_root=None):
        self.path = Path(root) / task_id
        self.id = task_id
        self.secrets = (api_key,)
        self.lock = threading.RLock()
        self.failure = None
        self.extended_failure = None
        self.set_extended_root(extended_root)
        self.sequence = 0
        self.index = {'schema': 1, 'task_id': task_id, 'started_utc': timestamp(),
                      'documents': {}, 'state': 'session' if task_id.startswith('session-') else 'started'}

    def set_extended_root(self, root):
        with self.lock:
            self.extended_path = Path(root) / self.id / 'diagnostics.jsonl' if root else None
            self.extended_failure = None

    @staticmethod
    def write_atomic(path, text):
        temporary = path.with_name('.' + uuid.uuid4().hex + '.tmp')
        try:
            temporary.write_text(text, encoding='utf-8')
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)

    def record(self, kind, *, instance_id=None, documents=(), **details):
        with self.lock:
            try:
                self.path.mkdir(parents=True, exist_ok=True)
                self.sequence += 1
                event = sanitize({'sequence': self.sequence, 'utc': timestamp(), 'kind': kind,
                                  'task_id': self.id, 'instance_id': instance_id, 'monotonic_s': time.monotonic(),
                                  'documents': documents, **details}, self.secrets)
                line=json.dumps(event,ensure_ascii=False)+'\n'
                with (self.path / 'events.jsonl').open('a', encoding='utf-8') as stream:
                    stream.write(line)
                if self.extended_path and not self.extended_failure:
                    try:
                        self.extended_path.parent.mkdir(parents=True,exist_ok=True)
                        with self.extended_path.open('a',encoding='utf-8') as stream:
                            stream.write(line)
                    except OSError as error:
                        self.extended_failure=str(error)
                index = self.index
                dirty = self.sequence == 1
                if kind == 'task_input':
                    index['prompt'] = event['text'][:200]
                    index['provider'] = event['provider']
                    index['mode'] = event['mode']
                    dirty = True
                if kind == 'drawing_layout_review':
                    index['drawing_review'] = event['review']['status']
                    dirty = True
                if kind in ('task_failed', 'task_completed'):
                    index['state'] = ('failed' if kind == 'task_failed' else
                                      'stopped' if event.get('interrupted') else
                                      'warning' if event.get('metrics',{}).get('model_verification_warning') else
                                      'draft' if index.get('drawing_review') == 'draft' else 'completed')
                    dirty = True
                for doc in event['documents']:
                    if not isinstance(doc, dict) or not doc.get('document_id'):
                        continue
                    identity = str(instance_id or '') + '/' + doc['document_id']
                    previous = index['documents'].get(identity, {})
                    link = {**previous, 'document_id': doc['document_id'], 'instance_id': instance_id}
                    if doc.get('title'):
                        link['title'] = doc['title']
                    file = document_file(doc)
                    if file:
                        link['path'] = file
                        link['paths'] = list(dict.fromkeys([*previous.get('paths', []), file]))
                    if link != previous:
                        index['documents'][identity] = link
                        dirty = True
                if dirty:
                    self.write_atomic(self.path / 'index.json',
                                      json.dumps(index, ensure_ascii=False, indent=2) + '\n')
            except (OSError, ValueError, TypeError) as error:
                self.failure = str(error)

    def store_asset(self, content, suffix):
        digest = hashlib.sha256(content).hexdigest()
        directory = self.path / 'attachments'
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / (digest + suffix)
        if not target.exists():
            temporary = directory / ('.' + uuid.uuid4().hex + '.tmp')
            try:
                temporary.write_bytes(content)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        return {'file': target.relative_to(self.path).as_posix(), 'sha256': digest, 'bytes': len(content)}

    def inputs(self, paths, source):
        for number, path in enumerate(paths, start=1):
            path = Path(path)
            origin = {'path': str(path), 'slot': f'attachment:{number}', 'source': source}
            try:
                with self.lock:
                    ref = self.store_asset(path.read_bytes(), INPUT_EXTENSIONS.get(path.suffix.lower(), '.bin'))
                self.record('attachment', **origin, **ref)
            except OSError as error:
                self.record('attachment_error', **origin, error=str(error))

    def cache_grb(self, source):
        directory=self.path/'source'
        directory.mkdir(parents=True,exist_ok=True)
        temporary=directory/('.'+uuid.uuid4().hex+'.tmp')
        try:
            before=source.stat()
            shutil.copyfile(source,temporary)
            after=source.stat()
            if (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):
                raise OSError('Файл GRB изменился во время копирования.')
            digest=file_digest(temporary)
            target=directory/(digest+'.grb')
            os.replace(temporary,target)
            return {'file':target.relative_to(self.path).as_posix(),'sha256':digest,'bytes':before.st_size}
        finally:
            temporary.unlink(missing_ok=True)

    def export_native(self, instances):
        """Include only rows tied to this bundle's explicit operation UUIDs."""
        operations = {}
        for row in records(self.path / 'events.jsonl'):
            instance = row.get('instance_id')
            if not isinstance(instance, str) or not re.fullmatch(r'\d+-\d+', instance):
                continue
            known = operations.setdefault(instance, set())
            operation = row.get('operation_id')
            if isinstance(operation, str):
                known.add(operation)
            result = row.get('result')
            if isinstance(result, dict):
                data = result.get('structuredContent')
                if isinstance(data, dict) and isinstance(data.get('children'), list):
                    known.update(child for child in data['children'] if isinstance(child, str))
        if not any(operations.values()):
            return
        matches = []
        for instance, ids in operations.items():
            for log in ('operations.jsonl', 'client-journal.jsonl'):
                for row in records(instances / instance / log):
                    if row.get('operation_id') in ids:
                        matches.append(json.dumps(sanitize({'instance_id': instance, 'source': log,
                                                           'entry': row}, self.secrets), ensure_ascii=False))
        if matches:
            self.write_atomic(self.path / 'cad-operations.jsonl', '\n'.join(matches) + '\n')

    def mcp_response(self, result):
        if not isinstance(result, dict):
            return result
        response = dict(result)
        if not isinstance(response.get('content'), list):
            return response
        blocks = []
        for block in response['content']:
            if not isinstance(block, dict) or block.get('type') != 'image':
                if isinstance(block, dict) and block.get('type') == 'text' and isinstance(block.get('text'), str):
                    try:
                        data = json.loads(block['text'])
                    except ValueError:
                        pass
                    else:
                        if data == response.get('structuredContent'):
                            continue
                        block = {**block, 'text': json.dumps(sanitize(data, self.secrets), ensure_ascii=False)}
                blocks.append(block)
                continue
            entry = {'type': 'image', 'mimeType': block.get('mimeType')}
            mime = entry['mimeType']
            suffix = IMAGE_EXTENSIONS.get(mime) if isinstance(mime, str) else None
            if suffix and isinstance(block.get('data'), str):
                try:
                    with self.lock:
                        entry.update(self.store_asset(base64.b64decode(block['data'], validate=True), suffix))
                except (OSError, ValueError) as error:
                    entry['error'] = str(error)
            blocks.append(entry)
        response['content'] = blocks
        return response


def journal_entries(root):
    entries = []
    for file in Path(root).glob('*/index.json'):
        try:
            item = json.loads(file.read_text(encoding='utf-8'))
            entries.append((file.parent, item))
        except (OSError, ValueError):
            continue
    return sorted(entries, key=lambda entry: entry[1].get('started_utc', ''), reverse=True)


def recurring_cad_errors(entries):
    counts = Counter()
    for path, index in entries:
        if index.get('state') == 'session':
            continue
        requests = {}
        try:
            for row in records(path / 'events.jsonl'):
                call = row.get('call_id')
                if row.get('kind') == 'mcp_request':
                    requests[call] = (row.get('arguments') or {}).get('id') or row.get('tool', 'MCP')
                elif row.get('kind') == 'mcp_response':
                    error = row.get('error')
                    code = error.get('code') if isinstance(error, dict) else None
                    if isinstance(code, str) and code:
                        counts[(requests.get(call, row.get('tool', 'MCP')), code)] += 1
                        break
        except (OSError, AttributeError):
            continue
    return [(operation, code, count) for (operation, code), count in counts.most_common() if count > 1]


def file_digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def _checked_source_file(base,entry,suffixes):
    filename=entry.get('file')
    digest=entry.get('sha256')
    if not isinstance(filename,str) or not isinstance(digest,str) or not re.fullmatch(r'[0-9a-f]{64}',digest):
        raise ValueError('В журнале нет пути или контрольной суммы исходного файла.')
    cached=(base/filename).resolve(strict=True)
    if not cached.is_relative_to(base) or not cached.is_file() or file_digest(cached)!=digest:
        raise ValueError('Контрольная сумма исходного файла не совпала.')
    if cached.suffix.lower() not in suffixes:
        raise ValueError('В журнале неподдерживаемый формат исходного файла.')
    return cached


def cached_user_attachments(journal_path,expected_count):
    base=journal_path.resolve(strict=True)
    attachments=[row for row in records(base/'events.jsonl') if row.get('kind')=='attachment'
                 and row.get('source')=='Вложение пользователя']
    if [entry.get('slot') for entry in attachments]!=[f'attachment:{i}' for i in range(1,expected_count+1)]:
        raise ValueError('В журнале сохранились не все исходные вложения.')
    return [_checked_source_file(base,entry,INPUT_EXTENSIONS.values()) for entry in attachments]


def stage_replay_inputs(journal_path,destination):
    """Copy verified journal inputs into a fresh workspace for an independent replay."""
    rows=list(records(journal_path/'events.jsonl'))
    request=next((row for row in rows if row.get('kind')=='task_input'),None)
    source=next((row for row in rows if row.get('kind')=='replay_input'),None)
    if not request or not request.get('text') or not source:
        raise ValueError('В журнале нет подтверждённых исходных данных для повтора.')
    role=source.get('target')
    if role not in ('new','existing') or (role=='existing' and not source.get('file')):
        raise ValueError('Для повтора требуется исходный сохранённый GRB.')
    attachments=[row for row in rows if row.get('kind')=='attachment' and
                 row.get('source')=='Вложение пользователя']
    if len(attachments)!=source.get('attachment_count'):
        raise ValueError('В журнале сохранились не все исходные вложения.')
    entries=[(row,'images') for row in attachments]
    if role=='existing':
        entries.insert(0,(source,'models'))
    base=journal_path.resolve(strict=True)
    assets=[]
    for index,(entry,subdirectory) in enumerate(entries,1):
        suffixes=('.grb',) if subdirectory=='models' else INPUT_EXTENSIONS.values()
        cached=_checked_source_file(base,entry,suffixes)
        assets.append((cached,Path(subdirectory)/f'{index}{cached.suffix.lower()}',entry['sha256']))
    destination.mkdir(parents=True,exist_ok=False)
    (destination/'output').mkdir()
    copied=[]
    for cached,relative,digest in assets:
        target=destination/relative
        target.parent.mkdir(exist_ok=True)
        shutil.copyfile(cached,target)
        if file_digest(target)!=digest:
            raise OSError('Контрольная сумма рабочей копии не совпала.')
        copied.append({'path':relative.as_posix(),'sha256':digest})
    manifest={'version':1,'task_id':request.get('task_id'),'target':role,
              'prompt':request['text'],'provider':request.get('provider'),'mode':request.get('mode'),
              'review':request.get('review'),'files':copied,'output':'output',
              'source_revision':source.get('revision'),'source_document_id':source.get('document_id'),
              'selection':next((row.get('selection') for row in rows if row.get('kind')=='selection_captured'),None),
              'selection_target':source.get('selection_target'),
              'clarifications':[row['text'] for row in rows
                                if row.get('kind')=='clarification_answer' and row.get('text')]}
    target=destination/'replay.json'
    TaskJournal.write_atomic(target,json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    return target


def native_geometry_summary(path):
    history={}
    for row in records(path / 'cad-operations.jsonl'):
        entry=row.get('entry')
        if row.get('source')!='operations.jsonl' or not isinstance(entry,dict):
            continue
        for moment,doc_key,measure_key in (('До','document_before','before'),('После','document_after','measurement')):
            if moment=='После' and entry.get('status')!='succeeded':continue
            document=entry.get(doc_key)
            evidence=entry.get(measure_key)
            if not isinstance(document,dict) or not isinstance(evidence,dict):
                continue
            identifier,revision=document.get('document_id'),document.get('revision')
            if not identifier or type(revision) is not int or evidence.get('scope')!='model' or evidence.get('valid') is not True:
                continue
            size=evidence.get('size_mm')
            if not isinstance(size,list) or len(size)!=3 or not all(type(n) in (int,float) and math.isfinite(n) for n in size):
                continue
            key=(row.get('instance_id'),identifier)
            moments=history.setdefault(key,{})
            previous=moments.get(moment)
            if (previous is None or (revision<previous[0] if moment=='До' else revision>=previous[0])):
                moments[moment]=(revision,document,evidence,entry.get('operation_id'))
    lines=[]
    for moments in history.values():
        for moment in ('До','После'):
            if moment not in moments:continue
            revision,document,evidence,operation=moments[moment]
            size=' × '.join(f'{n:g}' for n in evidence['size_mm'])
            name=document.get('title') or document['document_id']
            volume=evidence.get('volume_mm3')
            facts=[f'{size} мм']
            if type(evidence.get('body_count')) is int:
                facts.append(f'тел: {evidence["body_count"]}')
            if type(volume) in (int,float) and math.isfinite(volume):
                facts.append(f'объём {volume:g} мм³')
            lines.append(f'  {moment} · {name} · ревизия {revision} · '+', '.join(facts)+f' · UUID {operation}')
    return lines


def summarize(path, index):
    results = Counter()
    attempts = Counter()
    requests = {}
    latest_text = ''
    failures = {}
    deferred = Counter()
    assets = {}
    for row in records(path / 'events.jsonl'):
        kind = row.get('kind')
        if kind == 'mcp_request':
            arguments = row.get('arguments', {})
            operation = arguments.get('id') or row.get('tool', '?')
            requests[row.get('call_id')] = operation
            attempts[operation] += 1
        elif kind == 'mcp_response':
            operation = requests.get(row.get('call_id'), row.get('tool', '?'))
            status = row.get('status', '?')
            results[(operation, status)] += 1
            if status not in ('succeeded', 'ok'):
                error = row.get('error') or row.get('status')
                detail = json.dumps(error, ensure_ascii=False)[:350]
                failures[(operation, detail)] = row.get('sequence')
        elif kind == 'approval_decision' and not row.get('allowed'):
            failures[(row.get('tool') or kind, 'Вызов отклонён на этапе подтверждения')] = row.get('sequence')
        elif kind == 'model_tool_deferred':
            deferred[row.get('tool','?')] += 1
        elif kind in ('task_failed', 'attachment_error', 'model_tool_rejected', 'journal_export_error'):
            failures[(row.get('tool') or kind, str(row.get('text') or row.get('error'))[:350])] = row.get('sequence')
        elif kind in ('message_completed', 'model_verification_warning') and row.get('text'):
            latest_text = row['text']
        elif kind == 'attachment' and row.get('file'):
            assets[(row.get('source'), row.get('slot'), row['file'])] = row.get('path')
    lines = [index.get('prompt', 'Сеанс подключения'), 'Состояние — ' + index.get('state', '?'),
             'Папка — ' + str(path), '', 'Документы']
    for doc in index.get('documents', {}).values():
        lines.append(f"  {doc.get('path') or doc.get('title') or 'Без имени'} · {doc['document_id']}")
        lines.extend('    Ранее — '+alias for alias in doc.get('paths', []) if alias != doc.get('path'))
    geometry=native_geometry_summary(path)
    if geometry:
        lines.extend(['', 'Нативные обмеры модели', *geometry])
    lines.extend(['', 'Вызовы MCP и исходы'])
    lines.extend(f'  {operation} · {status} × {count}' for (operation, status), count in results.most_common())
    if attempts - Counter({op: sum(count for (name, _), count in results.items() if name == op) for op in attempts}):
        lines.append('  Есть запросы без ответа. Сверьте исход по UUID перед повтором.')
    if deferred:
        lines.extend(['', 'Команды отложены до чтения новой ревизии'])
        lines.extend(f'  {operation} × {count}' for operation,count in deferred.most_common())
    lines.extend(['', 'Ошибки и отказы'])
    lines.extend(f'  Строка {sequence} · {operation} · {error}' for (operation, error), sequence in failures.items())
    lines.extend(['', 'Вложения'])
    lines.extend(f'  {source}, {slot} · {file} · {origin}' for (source, slot, file), origin in assets.items())
    if latest_text:
        lines.extend(['', 'Последний ответ', latest_text])
    return '\n'.join(lines) + '\n'
