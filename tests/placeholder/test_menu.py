import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "system_files/usr/lib/atrium/placeholder"))

from menu import Menu  # noqa: E402


def test_down_then_accept_runs_restart():
    m = Menu()
    assert m.handle("down") is None
    assert m.handle("accept") == ["systemctl", "reboot"]


def test_accept_on_first_item_switches_to_desktop():
    assert Menu().handle("accept") == ["atrium-session-select", "desktop"]


def test_up_wraps_to_last():
    m = Menu()
    m.handle("up")
    assert m.selected == 2


def test_back_does_nothing():
    m = Menu()
    m.handle("down")
    assert m.handle("back") is None
    assert m.selected == 1


def test_every_item_reachable():
    m = Menu()
    seen = [m.selected]
    for _ in range(3):
        m.handle("down")
        seen.append(m.selected)
    assert seen == [0, 1, 2, 0]


def test_unknown_event_ignored():
    m = Menu()
    assert m.handle("start") is None
    assert m.selected == 0
