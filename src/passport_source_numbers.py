"""Exact numeric references for a bounded passport source selection."""

import math
import re
from decimal import Decimal


UNKNOWN_SOURCE_NUMBER = 'unknown'
_MAX_CANDIDATES = 64
_NUMBER = re.compile(
    r'(?<![\w.,/±+\-−])(?:[Øø⌀RrРр][ \t]*)?'
    r'(?P<number>[+\-−]?[0-9]+(?:[.,][0-9]+)?)(?P<unit>[ \t]*(?:мм|mm))?'
    r'(?![\w/]|[.,][0-9])',
    re.IGNORECASE,
)
_SEGMENT = re.compile(r'(?:[^.!?;\r\n]|\.(?=[0-9]))+')
_GLOBAL_MM = re.compile(
    r'(?:^|[.!?;\r\n])\s*(?:все\s+размеры\s+(?:(?:указаны|даны)\s+)?в\s+(?:мм|mm)'
    r'|all\s+dimensions\s+(?:are\s+)?in\s+mm)\s*(?=[.:;!?\r\n]|$)',
    re.IGNORECASE,
)
_NON_MM_SUFFIX = re.compile(
    r'\s*(?:[°%′″]|(?:(?:мм|mm)[²³23]|см|cm|дм|dm|м|m|км|km|дюйм\w*|inch(?:es)?|deg|'
    r'град\w*|шт|отв\w*|holes?)\b|[×xх]\s*[Øø⌀])',
    re.IGNORECASE,
)
_SPACED_SIGN = re.compile(r'[+\-−±][ \t]+$')


def _explicit_value(literal):
    text = literal.replace('−', '-').replace(',', '.')
    if len(text) > 32:
        return None
    value = float(text) if '.' in text else int(text)
    if type(value) is int:
        return value if abs(value) <= (1 << 53) - 1 else None
    return value if math.isfinite(value) and Decimal(str(value)) == Decimal(text) else None


def source_number_candidates(text, *, allow_global_mm=False, reviewed_unit=None):
    """Return exact source references. Offsets are Python character offsets [start, end)."""
    if not isinstance(text, str):
        raise ValueError('Source text must be a string')
    if reviewed_unit is not None and reviewed_unit != 'mm':
        raise ValueError('Reviewed source unit must be mm')
    global_mm = reviewed_unit == 'mm' or allow_global_mm is True and _GLOBAL_MM.search(text) is not None
    candidates = []
    for segment in _SEGMENT.finditer(text):
        clause = segment.group()
        for match in _NUMBER.finditer(clause):
            if _SPACED_SIGN.search(clause, 0, match.start()):
                continue
            if match['unit']:
                unit_source = 'adjacent'
            elif global_mm and not _NON_MM_SUFFIX.match(clause, match.end()):
                unit_source = 'reviewed' if reviewed_unit else 'declared'
            else:
                continue
            literal = match['number']
            value = _explicit_value(literal)
            if value is None:
                continue
            if len(candidates) == _MAX_CANDIDATES:
                raise ValueError('Too many source numbers; split the text into independent source segments')
            start = segment.start()+match.start('number')
            end = segment.start()+match.end('number')
            q_start = max(segment.start(),start-72)
            q_end = min(segment.end(),segment.start()+match.end()+72)
            quote = text[q_start:q_end]
            q_start += len(quote)-len(quote.lstrip())
            q_end -= len(quote)-len(quote.rstrip())
            candidates.append({
                'id': f'n{len(candidates)+1}', 'value':value, 'unit':'mm', 'unit_source':unit_source,
                'literal':literal, 'span':[start,end], 'quote':text[q_start:q_end], 'quote_span':[q_start,q_end],
            })
    return candidates


def _selection_choices(slots, candidates):
    if (not isinstance(slots, dict) or not 1 <= len(slots) <= 5
            or any(not isinstance(key, str) or not key.strip()
                   or not isinstance(description, str) or not description.strip()
                   for key,description in slots.items())):
        raise ValueError('Expected one to five named slots with descriptions')
    if not isinstance(candidates, list) or len(candidates) > _MAX_CANDIDATES:
        raise ValueError('Invalid source number references')
    ids = [row.get('id') if isinstance(row, dict) else None for row in candidates]
    if (any(not isinstance(identifier, str) or re.fullmatch(r'n[1-9][0-9]*',identifier) is None for identifier in ids)
            or len(ids) != len(set(ids))):
        raise ValueError('Invalid or duplicate source number reference')
    return [UNKNOWN_SOURCE_NUMBER,*ids]


def source_number_selection_schema(slots, candidates):
    """Constrain a response to one literal source reference or unknown per slot."""
    choices = _selection_choices(slots,candidates)
    return {
        'type':'object', 'additionalProperties':False, 'required':list(slots),
        'properties':{key:{'type':'string','enum':list(choices),'description':description}
                      for key,description in slots.items()},
    }


def parse_source_number_selection(proposal, slots, candidates):
    """Validate the entire selection and return identifiers only. Unknown becomes None."""
    choices = _selection_choices(slots,candidates)
    if not isinstance(proposal, dict) or proposal.keys() != slots.keys():
        raise ValueError('Expected exactly the offered slot keys')
    selected = {}
    seen = set()
    for key in slots:
        identifier = proposal[key]
        if not isinstance(identifier, str) or identifier not in choices:
            raise ValueError(f'{key}: unknown source number reference')
        if identifier == UNKNOWN_SOURCE_NUMBER:
            selected[key] = None
            continue
        if identifier in seen:
            raise ValueError(f'{key}: source number reference already selected')
        selected[key] = identifier
        seen.add(identifier)
    return selected
