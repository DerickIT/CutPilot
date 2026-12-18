#!/usr/bin/env python3
"""Offline validation of packaged JSON fixtures; stdlib only."""
import json
from pathlib import Path
base=Path(__file__).resolve().parents[1]
files=sorted(base.glob('docs/contracts/**/*.json'))
for p in files:
    with p.open(encoding='utf-8') as f:
        data=json.load(f)
    assert isinstance(data,dict), p
    print('OK',p.relative_to(base))
assert len(files)>=5
plan=json.loads((base/'docs/contracts/examples/edit-plan.valid.json').read_text(encoding='utf-8'))
assert plan['schema_version']==1
assert plan['scenes'][0]['start_ms']>=0
print('Validated',len(files),'JSON documents (syntax + sample sanity)')
