"""Menu logic for the Phase 1 placeholder launcher (replaced by the real launcher in Plan 2)."""

ITEMS = [
    ("Switch to Desktop", ["atrium-session-select", "desktop"]),
    ("Sleep", ["systemctl", "suspend"]),
    ("Restart", ["systemctl", "reboot"]),
    ("Shut Down", ["systemctl", "poweroff"]),
]


class Menu:
    def __init__(self) -> None:
        self.items: list[tuple[str, list[str]]] = list(ITEMS)
        self.selected: int = 0

    def move(self, delta: int) -> None:
        self.selected = (self.selected + delta) % len(self.items)

    def handle(self, event: str) -> list[str] | None:
        """Apply one input event ("up", "down", "accept", "back").

        Returns the command to run for "accept", otherwise None.
        """
        if event == "up":
            self.move(-1)
        elif event == "down":
            self.move(1)
        elif event == "accept":
            return list(self.items[self.selected][1])
        return None
