"""Run with the installed Home Assistant Python; no physical device is contacted."""
import asyncio
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch

from custom_components.karaoke_storage import async_setup_entry
from custom_components.karaoke_storage.library import list_projects, read_project
from custom_components.karaoke_storage.media_source import KaraokeSource
from custom_components.karaoke_storage.playback import KaraokeProjectView
from custom_components.karaoke_storage.storage import save_project
from homeassistant.components.media_source import Unresolvable
from aiohttp import web


async def main():
    with TemporaryDirectory() as directory:
        project = json.dumps({"songInfo": {"title": "Dison", "artist": "Test"},
                              "lyrics": [{"text": "Bonjour", "start": 0, "end": 2}]})
        relative = save_project(directory, project, NS(filename="song.mp3", file=io.BytesIO(b"audio")), "")
        identifier = relative.split('/')[0]
        assert list_projects(directory, "")[0]["title"] == "Dison — Test"
        assert not (Path(directory) / "karaoke").exists()
        (Path(directory) / 'unrelated.txt').write_text('private')
        incomplete = Path(directory) / ('b' * 32)
        incomplete.mkdir()
        (incomplete / 'niveau.json').write_text('{}')
        assert len(list_projects(directory, "")) == 1
        for invalid in ['../secret', '', 'a' * 31, '../' + identifier]:
            try:
                read_project(directory, "", invalid)
                raise AssertionError('Traversal accepted')
            except ValueError:
                pass

        async def executor(fn, *args):
            return fn(*args)
        services = NS(async_register=Mock(), async_call=AsyncMock())
        state = NS(state='idle', attributes={})
        hass = NS(data={}, config=NS(media_dirs={'Karaoké': directory}),
                  states=NS(get=Mock(return_value=state)), services=services,
                  http=NS(register_view=Mock()), async_add_executor_job=executor)
        options = {'media_directory': 'Karaoké', 'project_subdirectory': ''}
        with patch('custom_components.karaoke_storage.async_setup_panel', new=AsyncMock()):
            await async_setup_entry(hass, NS(data=options, options={}, async_on_unload=Mock(), add_update_listener=Mock()))
        handler = next(call.args[2] for call in services.async_register.call_args_list if call.args[1] == 'play_project')
        source = KaraokeSource(hass)
        root = await source.async_browse_media(NS(identifier=''))
        assert len(root.children) == 1 and root.children[0].media_content_type == 'audio/mpeg'
        assert root.thumbnail and root.children[0].title == 'Dison — Test'
        with patch('custom_components.karaoke_storage.media_source.er.async_get') as registry, \
             patch('custom_components.karaoke_storage.playback.async_sign_path', side_effect=lambda h, p, e: p + '?authSig=test'), \
             patch('custom_components.karaoke_storage.playback.get_url', return_value='https://ha.example'):
            registry.return_value.async_get.return_value = NS(platform='cast')
            # Multimedia is audio only, even on a screen.
            for target in [None, 'media_player.screen']:
                media = await source.async_resolve_media(NS(identifier=identifier, target_media_player=target))
                assert media.mime_type == 'audio/mpeg' and '/audio?authSig=' in media.url
            call = NS(data={'project_id': identifier, 'entity_id': 'media_player.screen'}, context=None)
            await handler(call)
            data = services.async_call.call_args.args[2]
            assert data['media_content_type'] == 'karaoke_storage_web'
            assert '/receiver/index.html#project=' in data['media_content_id']
            state.attributes['device_class'] = 'speaker'
            await handler(call)
            assert services.async_call.call_args.args[2]['media_content_type'] == 'audio/mpeg'
            registry.return_value.async_get.return_value = NS(platform='sonos')
            state.attributes.clear()
            await handler(call)
            assert services.async_call.call_args.args[2]['media_content_type'] == 'audio/mpeg'
            try:
                await source.async_resolve_media(NS(identifier='c' * 32, target_media_player=None))
                raise AssertionError('Missing project accepted')
            except Unresolvable:
                pass
        view = KaraokeProjectView(hass)
        response = await view.get(None, identifier, 'project')
        assert json.loads(response.body)['songInfo']['title'] == 'Dison'
        assert isinstance(await view.get(None, identifier, 'audio'), web.FileResponse)
        try:
            await view.get(None, identifier, 'secret')
            raise AssertionError('Unknown file accepted')
        except web.HTTPNotFound:
            pass
    print('PASS: library, existing uploads, incomplete files, traversal, audio-only media, Cast screen, speaker/non-Cast fallback, project/audio endpoints.')


asyncio.run(main())
