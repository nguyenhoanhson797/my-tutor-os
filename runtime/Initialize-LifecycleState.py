"""Provision a fresh local authority, never replace an existing ledger."""
import os
from pathlib import Path
from deeptutor.platform.operations.ledger import DeletionLedger

root = Path(__file__).resolve().parent
ledger_path = root / 'state' / 'deletion-ledger.jsonl'
upstream = root / 'state' / 'upstream'
backups = root / 'backups'
ledger_path.parent.mkdir(parents=True, exist_ok=True)
upstream.mkdir(parents=True, exist_ok=True)
backups.mkdir(parents=True, exist_ok=True)
# Explicit empty provision. Existing authority is a hard failure, never reset.
with ledger_path.open('x', encoding='utf-8') as stream:
    stream.flush()
    os.fsync(stream.fileno())
ledger = DeletionLedger(ledger_path)
ledger.require_ready()
environment_path = root / 'platform.env'
existing = environment_path.read_text(encoding='utf-8')
values = {
    'PLATFORM_DELETION_LEDGER_PATH': str(ledger_path),
    'PLATFORM_AGENT_STATE_ROOT': str(upstream),
    'PLATFORM_BACKUP_ROOT': str(backups),
    'PLATFORM_MAINTENANCE': 'false',
}
known = {line.split('=', 1)[0]: line.split('=', 1)[1] for line in existing.splitlines() if '=' in line}
for name, value in values.items():
    if name in known and known[name] != value:
        raise RuntimeError(f'{name} already configured differently; refusing overwrite')
missing = [f'{name}={value}' for name, value in values.items() if name not in known]
if missing:
    with environment_path.open('a', encoding='utf-8') as stream:
        if existing and not existing.endswith('\n'):
            stream.write('\n')
        stream.write('\n'.join(missing) + '\n')
print('External local deletion ledger ready; existing state and private credentials preserved.')
