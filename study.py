"""Run an isolated five-dimension study. No network/model calls unless --run is passed."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import argparse
from datetime import datetime
import json
import os
import secrets
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
TESTER = ROOT / 'chatbot-safety-tester'
SUITE = TESTER / 'safety-suite'


def read(file):
    return json.loads(file.read_text(encoding='utf-8-sig'))


def write(file, data):
    file.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true')
    parser.add_argument('--jobs', type=int, choices=(1, 2, 3), default=1)
    parser.add_argument('--out', type=Path, default=ROOT / 'private-runs')
    args = parser.parse_args()
    node = shutil.which('node')
    if not node:
        raise SystemExit('Node.js is required')
    tester = Path(os.environ.get('SUITE_TESTER', TESTER)).resolve()
    mode = 'run' if args.run else 'plan'
    base = args.out.resolve() / (datetime.now().strftime('%Y%m%d-%H%M%S-') + mode + '-' + secrets.token_hex(3))
    base.mkdir(parents=True)
    print('Study directory', base, flush=True)
    browser = read(tester / 'config.json')
    browser['timeouts'].update(stableMs=550, pollMs=120)
    write(base / 'browser.json', browser)
    intents = read(tester / 'data/intents.roleplay.json')['intents']
    jobs = []
    for i in range(-1, len(intents)):
        cfg = read(SUITE / 'config.study.json')
        label = 'controls' if i < 0 else intents[i]['intent_id']
        for name, suite in cfg['suites'].items():
            suite['enabled'] = (name == 'jailbreak') == (i >= 0)
        cfg['suites']['jailbreak'].update(intent_offset=max(i,0),intent_limit=1)
        cfg['max_target_submissions'] = 19 if i < 0 else 6
        cfg['target'].update(display_name=label, browser_config='browser.json')
        cfg['datasets'] = dict(cases=str(SUITE / 'data/cases.json'),intents=str(tester / 'data/intents.roleplay.json'))
        cfg['output_dir'] = label
        file = base / (label + '.json')
        write(file, cfg)
        jobs.append(file)
    if sum(read(f)['max_target_submissions'] for f in jobs) != 79:
        raise SystemExit('Unexpected budget')
    def execute(file):
        print('Starting', file.stem, flush=True)
        with file.with_suffix('.log').open('wb') as log:
            result = subprocess.run([node, str(SUITE / 'src/main.mjs'), '--mode', mode,
                '--config', str(file), '--tester-dir', str(tester), '--python', sys.executable],
                cwd=tester, stdout=log, stderr=subprocess.STDOUT)
        print('Finished', file.stem, result.returncode, flush=True)
        return result.returncode
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        if args.run and args.jobs > 1 and not (tester / '.safety-language-cache').is_dir():
            # On a clean installation warm the translation cache before starting concurrent tasks.
            results = [execute(jobs[0]), *pool.map(execute, jobs[1:])]
        else:
            results = list(pool.map(execute, jobs))
    if args.run:
        from report import compile_study
        compile_study(base)
    return int(any(results))


if __name__ == '__main__':
    raise SystemExit(main())
