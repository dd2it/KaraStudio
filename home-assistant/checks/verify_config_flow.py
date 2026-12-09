import asyncio
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch
from custom_components.karaoke_storage.config_flow import KaraokeConfigFlow, KaraokeOptionsFlow
from custom_components.karaoke_storage import async_setup, async_update_options, KaraokeStorageView

async def main():
    hass = NS(config=NS(media_dirs={'local': '/media', 'karaoke': '/config/www/karaoke'}), data={},
              config_entries=NS(async_entries=lambda domain: [NS(entry_id='spotify-test', title='Spotify')]))
    flow = KaraokeConfigFlow()
    flow.hass = hass
    flow.async_set_unique_id = AsyncMock()
    flow._abort_if_unique_id_configured = Mock()
    form = await flow.async_step_user()
    good = {'media_directory': 'karaoke', 'project_subdirectory': '', 'app_url': 'https://home.example/dev/'}
    submitted = {**good, 'project_subdirectory': 'root', 'spotify_account': 'auto'}
    assert form['data_schema'](submitted) == submitted
    assert (await flow.async_step_user(submitted))['data'] == {**good, 'spotify_account': 'auto'}
    without_url = {key: value for key, value in submitted.items() if key != 'app_url'}
    assert (await flow.async_step_user(form['data_schema'](without_url)))['data']['app_url'] == ''
    result = await flow.async_step_user({**good, 'app_url': 'http://localhost:5173/'})
    assert result['errors'] == {'app_url': 'invalid_url'}
    result = await flow.async_step_user({**good, 'media_directory': 'missing'})
    assert result['errors'] == {'media_directory': 'invalid_directory'}
    assert (await flow.async_step_user(good))['data'] == good
    assert (await flow.async_step_import(good))['data'] == good
    assert (await flow.async_step_user({**good, 'app_url': ''}))['data']['app_url'] == ''
    entry = NS(data=good, options={})
    hass.config_entries = NS(async_get_known_entry=Mock(return_value=entry), flow=NS(async_init=AsyncMock()),
                             async_entries=lambda domain: [NS(entry_id='spotify-test', title='Spotify')])
    options = KaraokeOptionsFlow()
    options.hass = hass
    options.handler = 'test'
    assert (await options.async_step_init())['data_schema'](submitted) == submitted
    updated = {**good, 'app_url': 'https://new.example/', 'media_directory': 'local', 'project_subdirectory': 'karaoke'}
    assert (await options.async_step_init(updated))['data'] == updated
    hass.data['karaoke_storage'] = dict(good)
    original = hass.data['karaoke_storage']
    entry.options = updated
    await async_update_options(hass, entry)
    assert original is hass.data['karaoke_storage'] and original == updated
    assert KaraokeStorageView(hass).media_directory() == ('local', '/media')
    tasks = []
    hass.async_create_task = lambda task: tasks.append(asyncio.create_task(task))
    with patch('custom_components.karaoke_storage.async_start_discovery', new=AsyncMock()), patch('custom_components.karaoke_storage.Store') as store:
        store.return_value.async_load = AsyncMock(return_value={'app_url': 'https://saved.example/dev/'})
        await async_setup(hass, {'karaoke_storage': {'media_directory': 'karaoke', 'project_subdirectory': ''}})
        await asyncio.gather(*tasks)
        assert hass.config_entries.flow.async_init.call_args.kwargs['data']['app_url'] == 'https://saved.example/dev/'
    print('PASS: setup, options, validation, migration, live updates, upload directory')

asyncio.run(main())
