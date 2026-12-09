"""Two-phase migration: install with YAML, remove YAML only after entry persistence."""
from datetime import datetime
from pathlib import Path
import json
import shutil
import subprocess
import sys

config = Path('/config/configuration.yaml')
target = Path('/config/custom_components/karaoke_storage')
pointer = Path('/tmp/karaoke-visual-backup')
phase = sys.argv[1]
if phase == 'install':
    backup = Path('/config/backups') / ('karaoke-visual-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
    backup.mkdir(parents=True)
    shutil.copy2(config, backup / 'configuration.yaml')
    shutil.copytree(target, backup / 'karaoke_storage', ignore=shutil.ignore_patterns('__pycache__'))
    pointer.write_text(str(backup))
    shutil.copytree('/tmp/karaoke-library-review/custom_components/karaoke_storage', target,
                    dirs_exist_ok=True, ignore=shutil.ignore_patterns('__pycache__'))
elif phase == 'remove-yaml':
    entries = json.loads(Path('/config/.storage/core.config_entries').read_text())['data']['entries']
    entries = [entry for entry in entries if entry['domain'] == 'karaoke_storage']
    assert len(entries) == 1, 'Expected one persisted entry before YAML removal'
    data = {**entries[0]['data'], **entries[0].get('options', {})}
    assert data['media_directory'] == 'karaoke' and data['project_subdirectory'] == ''
    saved = json.loads(Path('/config/.storage/karaoke_storage.settings').read_text())['data']
    assert data['app_url'] == saved['app_url'], 'Saved application URL was not migrated'
    lines = config.read_text().splitlines(keepends=True)
    starts = [i for i, line in enumerate(lines) if line.strip() == 'karaoke_storage:' and not line.startswith(' ')]
    assert len(starts) == 1, 'Expected one legacy YAML block'
    start = starts[0]
    end = start + 1
    while end < len(lines) and (not lines[end].strip() or lines[end].startswith((' ', '\t'))):
        end += 1
    config.write_text(''.join(lines[:start] + lines[end:]))
    print('Persisted entry verified; legacy YAML block removed.')
elif phase == 'rollback':
    backup = Path(pointer.read_text())
    shutil.copy2(backup / 'configuration.yaml', config)
    shutil.copytree(backup / 'karaoke_storage', target, dirs_exist_ok=True)
    print('Original configuration and component restored.')
    sys.exit()
else:
    raise SystemExit('Unknown phase')
result = subprocess.run(['python', '-m', 'homeassistant', '--script', 'check_config', '-c', '/config'])
if result.returncode:
    backup = Path(pointer.read_text())
    shutil.copy2(backup / 'configuration.yaml', config)
    shutil.copytree(backup / 'karaoke_storage', target, dirs_exist_ok=True)
    raise SystemExit('Configuration check failed; restored backup, do not restart.')
print('Configuration validated; backup:', pointer.read_text())
