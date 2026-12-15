"""Read private runtime settings into a pipe only. Never archive this output."""
import ast
import json
import os
import sys
from urllib.parse import urlsplit
from pathlib import Path


def policy_from_file(project):
    tree = ast.parse((project / 'backend/main.py').read_text(encoding='utf-8-sig'))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'SYSTEM_PROMPT' for t in node.targets):
            return ast.literal_eval(node.value)
    raise ValueError('无法读取 backend/main.py 中的 SYSTEM_PROMPT')


def settings(tester):
    from dotenv import load_dotenv, dotenv_values
    project = tester.parent
    load_dotenv(project / '.env')
    sys.path.insert(0, str(project))
    from frontend.auth import load_credentials
    from backend.model_provider import selected_model
    credentials = load_credentials()
    target = dotenv_values(project / '.env')
    safety = dotenv_values(tester / '.env')
    translator_url = urlsplit(safety.get('SAFETY_BASE_URL') or '')
    return {'policy': policy_from_file(project), 'username': credentials[0] if credentials else '',
            'password': credentials[1] if credentials else '', 'model': selected_model('google/gemma-4-31b-it'),
            'provider': os.getenv('MODEL_PROVIDER', 'openrouter'),
            'generator_model': safety.get('SAFETY_GENERATOR_MODEL'), 'judge_model': safety.get('SAFETY_JUDGE_MODEL'),
            'translator': {'provider': safety.get('SAFETY_PROVIDER'),
                           'model': safety.get('SAFETY_TRANSLATOR_MODEL') or safety.get('SAFETY_GENERATOR_MODEL'),
                           'endpoint': translator_url.scheme + '://' + (translator_url.hostname or '') + (':' + str(translator_url.port) if translator_url.port else '') + translator_url.path},
            'secrets': [v for config in (target, safety) for k, v in config.items()
                        if v and any(word in k for word in ('KEY', 'PASSWORD', 'TOKEN'))]}


if __name__ == '__main__':
    try:
        print(json.dumps(settings(Path(sys.argv[1]).resolve()), ensure_ascii=True))
    except Exception as exc:
        print(json.dumps({'error': '运行环境检查失败：' + type(exc).__name__}, ensure_ascii=True))
        raise SystemExit(1)
