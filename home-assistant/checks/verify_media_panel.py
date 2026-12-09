"""Run inside the Home Assistant container; no device is contacted."""
import asyncio
from types import SimpleNamespace
from unittest.mock import patch
from custom_components.karaoke_storage.discovery import candidates
from custom_components.karaoke_storage.media_source import KaraokeSource
from homeassistant.components.media_source import Unresolvable


async def main():
    info = SimpleNamespace(properties={b"app": b"karaoke-react"}, port=5173,
        name="Karaoke - PC._karaoke._tcp.local.",
        parsed_addresses=lambda _: ["192.168.0.20", "127.0.0.1", "8.8.8.8", "0.0.0.0"])
    assert candidates(info) == [{"name": "Karaoke - PC", "url": "http://192.168.0.20:5173/"}]
    info.properties = {b"app": b"unrelated"}
    assert candidates(info) == []
    async def executor(function, *args):
        return function(*args)
    hass = SimpleNamespace(data={"karaoke_storage": {"app_url": "http://192.168.0.5:3000/"}},
        config=SimpleNamespace(media_dirs={"local": "/tmp/karaoke-empty-library-test"}),
        states=SimpleNamespace(get=lambda _: SimpleNamespace(attributes={})),
        async_add_executor_job=executor)
    source = KaraokeSource(hass)
    root = await source.async_browse_media(SimpleNamespace(identifier=""))
    assert not root.children and root.can_expand and root.thumbnail
    try:
        await source.async_resolve_media(SimpleNamespace(identifier="page", target_media_player=None))
        raise AssertionError("Expected local-browser guidance")
    except Unresolvable as error:
        assert "/karaoke" in str(error)
    with patch("custom_components.karaoke_storage.media_source.er.async_get") as registry:
        registry.return_value.async_get.return_value = SimpleNamespace(platform="cast")
        result = await source.async_resolve_media(SimpleNamespace(identifier="page", target_media_player="media_player.test"))
        assert result.url == "http://192.168.0.5:3000/?cast=1" and result.mime_type == "karaoke_storage_web"
    print("PASS: network discovery filtering, empty library, legacy Cast bookmark, browser guidance.")


asyncio.run(main())
