"""Deploy the reviewed integration on this installation, preserving a rollback copy."""
from datetime import datetime
from pathlib import Path
import shutil
import subprocess

config = Path('/config/configuration.yaml')
target = Path('/config/custom_components/karaoke_storage')
source = Path('/tmp/karaoke-library-review/custom_components/karaoke_storage')
text = config.read_text()
old_media = '    www: /config/www'
old_option = '  media_directory: www'
if text.count(old_media) != 1 or text.count(old_option) != 1:
    raise SystemExit('Configuration changed; inspect the media settings before installing.')
updated = text.replace(old_media, '    karaoke: /config/www/karaoke').replace(
    old_option, '  media_directory: karaoke\n  project_subdirectory: ""')
backup = Path('/config/backups') / ('karaoke-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True)
shutil.copy2(config, backup / 'configuration.yaml')
shutil.copytree(target, backup / 'karaoke_storage', ignore=shutil.ignore_patterns('__pycache__'))
shutil.copytree(source, target, dirs_exist_ok=True, ignore=shutil.ignore_patterns('__pycache__'))
config.write_text(updated)
result = subprocess.run(['python', '-m', 'homeassistant', '--script', 'check_config', '-c', '/config'])
if result.returncode:
    shutil.copy2(backup / 'configuration.yaml', config)
    shutil.copytree(backup / 'karaoke_storage', target, dirs_exist_ok=True)
    raise SystemExit('Configuration validation failed; original configuration and component restored. No restart.')
print('Configuration validated. Backup:', backup)
