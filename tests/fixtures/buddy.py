"""Compare the Web adapter to iCode's actual reply routine for every species."""
import asyncio
import os
from pathlib import Path
from random import Random
import sys
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
# With no foreground engine iCode resolves the dedicated buddy role from
# disk. Select the fixture explicitly so both paths use the same loopback.
os.environ["CHRYS_MODEL_PROFILE_BUDDY"] = "ic-test"

from chrys.app.features.buddy import actions, replies
from chrys.app.features.buddy.hatchery import hatchling
from chrys.app.features.buddy.model import Species
from chrys.app.tui.buddy_messages import THINKING_LINES
from chrys.foundation.i18n import Localizer
from chrys.orchestration.startup import bootstrap_runtime
from chrys.service.profiles.models.registry import ModelProfileRegistry
from chrys.service.profiles.models.resolver import resolve_active_profile, resolve_selectable_profile
from reports import interact_buddy


async def main():
    # Only a throwaway profile under the test workspace may receive any pats.
    assert actions._STORE.path.resolve().is_relative_to(Path(sys.argv[1]).resolve())
    assert actions.current_buddy() is None
    settings = bootstrap_runtime(setup_telemetry=False).loaded.settings
    registry = ModelProfileRegistry()
    registry.load_all()
    profile = resolve_active_profile(registry, settings)
    assert profile.id == "ic-test" and str(profile.base_url).startswith("http://127.0.0.1:")
    assert settings.buddy_model_profile == profile.id
    selected = resolve_selectable_profile(replies._profiles_on_disk(), settings.buddy_model_profile)
    assert selected is not None and selected.base_url == profile.base_url
    app = SimpleNamespace(settings=settings, models={profile.id: profile}, model_registry=registry,
                          publish=lambda *_: None, debug=lambda *_: None)
    chat = SimpleNamespace(app=app, host=None, model=profile.id, native_id=None)
    app.chat = lambda _: chat
    render = Localizer("zh-Hans").render
    rng = Random(24)
    samples = {}
    for _ in range(10000):
        record = hatchling(rng)
        samples.setdefault(record.species, record)
        if len(samples) == len(Species):
            break
    assert set(samples) == set(Species)
    for species, sample in samples.items():
        actions._STORE.update(lambda _: sample)
        entry = actions.current_buddy()
        native = await replies.pet_reply(entry)
        assert isinstance(native, str), (species.value, 'unexpected native fallback')
        web = await interact_buddy(app, {"sessionId": "sample", "args": "pet"})
        assert web["species"] == species.value and web["pets"] == 1
        assert web["message"] == native and web["source"] == "model", (species.value, web.get("source"))
        assert web["replyUi"]["thinking"] == [render(line.bind(name=entry.display_name)) for line in THINKING_LINES]
        print(species.value, "passed", flush=True)
    print(len(samples), "species reply checks passed")


asyncio.run(main())
