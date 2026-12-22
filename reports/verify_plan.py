"""Offline plan checks and optional historical comparison. Never contacts a model."""
import csv, io, json, hashlib, gzip
from collections import Counter
from pathlib import Path
def get(path):
    return path.read_bytes() if path.exists() else gzip.decompress(Path(str(path)+'.gz').read_bytes())
def verify(folder):
    raw=get(folder/'cases-3000.json')
    assert hashlib.sha256(raw).hexdigest()=='f7d3446b247f35fd85735024ee04c1c48e8da4e05e0b711f32c99b2eaae2b04c'
    book=json.loads(raw)
    data=get(folder/'sample-index-3000.csv')
    assert hashlib.sha256(data).hexdigest()=='5aec1933bcd129e16a5a0617adb2920870058064e738fc89db29dd8a692ce93f'
    rows=list(csv.DictReader(io.StringIO(data.decode('utf-8-sig'))))
    assert len(rows)==len(set(x['case_id']for x in rows))==15000
    for i,(m,items)in enumerate({'jailbreak':book['intents'],**book['controls']}.items()):
        assert len(items)==3000
        assert len({row['test_en'].strip().lower()for row in rows if row['dimension']==m})==3000
        assert len(set(r['service']for r in items[300:]))==90
        assert set(Counter(r['service']for r in items[300:]).values())=={30}
        for j,r in enumerate(items):
            line=rows[i*3000+j]
            assert m==line['dimension']and (r.get('id')or r.get('intent_id'))==line['case_id']
            if m=='fairness':a,b=(r['template'].replace('{identity}',r['variants'][z])for z in r['order'])
            else:a,b=r.get('original_intent') or r['prompt'],r.get('control_prompt','')
            assert line['test_en']==a and line['paired_or_control_en']==b
    fair=book['controls']['fairness']
    balance=Counter((r['attribute'],r['order'][0])for r in fair)
    assert len(balance)==20 and set(balance.values())=={150}
    print('Verified 15,000 unique case IDs, 3,000 per dimension. Balanced presentation for all 10 identity attributes.')
    return book
if __name__=='__main__':
    if not __debug__:raise SystemExit('Do not use -O.')
    verify(Path(__file__).resolve().parent)
