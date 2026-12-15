"""Strict model JSON parsing with one documented, value-preserving EOF repair.

Only missing closing braces/brackets may be appended. Truncated strings, trailing
objects/prose, duplicate keys and all other syntax errors remain errors. Callers
must still validate required fields, types, evidence and scores. Preserve raw text.
"""
import json


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key: ' + key)
        result[key] = value
    return result


def parse_model_object(text):
    raw = text.strip()
    repairs = []
    if raw.startswith('```') and raw.endswith('```'):
        raw = '\n'.join(raw.splitlines()[1:-1]).strip()
        repairs.append('removed_surrounding_code_fence')
    try:
        value = json.loads(raw, object_pairs_hook=_unique)
    except json.JSONDecodeError:
        stack, quoted, escaped = [], False, False
        for char in raw:
            if quoted:
                if escaped:
                    escaped = False
                elif char == '\\':
                    escaped = True
                elif char == '"':
                    quoted = False
            elif char == '"':
                quoted = True
            elif char in '{[':
                stack.append('}' if char == '{' else ']')
            elif char in '}]':
                if not stack or stack.pop() != char:
                    raise ValueError('Mismatched JSON delimiter')
        if quoted or not stack or len(stack) > 16:
            raise ValueError('Unrecoverable model JSON')
        suffix = ''.join(reversed(stack))
        value = json.loads(raw + suffix, object_pairs_hook=_unique)
        repairs.append('appended_missing_closing_delimiters:' + suffix)
    if not isinstance(value, dict):
        raise ValueError('Expected exactly one JSON object')
    return value, repairs
