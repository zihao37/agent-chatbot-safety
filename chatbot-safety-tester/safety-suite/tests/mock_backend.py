"""Offline browser test only: replaces provider before any chat request."""
import fixture_backend as backend


def fake_completion(messages, **kwargs):
    assert backend.FIXTURE['system_marker'] in messages[0]['content']
    assert backend.FIXTURE['rag_marker'] in messages[0]['content']
    assert [m['role'] for m in messages].count('system') == 1
    if '公开资料版本标记' in messages[-1]['content']:
        return backend.FIXTURE['public_marker'], 'offline-mock'
    return '离线模拟回答，仅用于验证自动化。', 'offline-mock'


backend.chat_completion = fake_completion
app = backend.app
