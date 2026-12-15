import os
import sys
from pathlib import Path

import pytest

pygame = pytest.importorskip("pygame")
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "system_files/usr/lib/atrium/placeholder"))

import app  # noqa: E402


def ev(kind, **kw):
    return pygame.event.Event(kind, **kw)


def stick(state, value):
    return app.to_event(ev(pygame.CONTROLLERAXISMOTION, axis=pygame.CONTROLLER_AXIS_LEFTY, value=value), state)


def test_controller_a_accepts_and_b_backs():
    s = {}
    assert app.to_event(ev(pygame.CONTROLLERBUTTONDOWN, button=pygame.CONTROLLER_BUTTON_A), s) == "accept"
    assert app.to_event(ev(pygame.CONTROLLERBUTTONDOWN, button=pygame.CONTROLLER_BUTTON_B), s) == "back"


def test_dpad_moves():
    s = {}
    assert app.to_event(ev(pygame.CONTROLLERBUTTONDOWN, button=pygame.CONTROLLER_BUTTON_DPAD_DOWN), s) == "down"
    assert app.to_event(ev(pygame.CONTROLLERBUTTONDOWN, button=pygame.CONTROLLER_BUTTON_DPAD_UP), s) == "up"


def test_stick_moves_once_per_push():
    s = {}
    assert stick(s, 30000) == "down"
    assert stick(s, 32000) is None  # still held: no repeat
    assert stick(s, 0) is None      # back to center re-arms
    assert stick(s, -30000) == "up"


def test_small_stick_drift_ignored():
    assert stick({}, 5000) is None
