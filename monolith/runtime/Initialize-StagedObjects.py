"""Exclusive local staging authority provisioning; never reset existing records."""
import os
from pathlib import Path

root = Path(__file__).resolve().parent
ledger = root / 'state' / 'staged-objects.jsonl'
ledger.parent.mkdir(parents=True, exist_ok=True)
with ledger.open('x', encoding='utf-8') as stream:
    stream.flush()
    os.fsync(stream.fileno())
environment = root / 'platform.env'
existing = environment.read_text(encoding='utf-8')
values = {
    'PLATFORM_STAGED_OBJECTS_PATH': str(ledger),
    'PLATFORM_CLAMAV_HOST': '127.0.0.1',
    'PLATFORM_CLAMAV_PORT': '53310',
}
known = {line.split('=', 1)[0]: line.split('=', 1)[1] for line in existing.splitlines() if '=' in line}
for name, value in values.items():
    if name in known and known[name] != value:
        raise RuntimeError(f'{name} already configured differently; refusing overwrite')
missing = [f'{name}={value}' for name, value in values.items() if name not in known]
if missing:
    with environment.open('a', encoding='utf-8') as stream:
        if existing and not existing.endswith('\n'):
            stream.write('\n')
        stream.write('\n'.join(missing) + '\n')
print('Created empty external staged-object authority and private local scanner configuration.')
