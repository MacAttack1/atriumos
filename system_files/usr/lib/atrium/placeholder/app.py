"""Phase 1 placeholder launcher: a full-screen, controller-driven power menu.

Throwaway. Proves the Gaming session, input and mode switching work. Replaced by
the real launcher in Plan 2.
"""

import subprocess
import sys
from pathlib import Path

import pygame
from pygame._sdl2 import controller

sys.path.insert(0, str(Path(__file__).resolve().parent))
from menu import Menu  # noqa: E402

BG = (14, 16, 20)
FG = (236, 238, 242)
DIM = (130, 136, 148)
ACCENT = (94, 156, 255)
AXIS_THRESHOLD = 20000  # of 32767

KEYS = {
    pygame.K_UP: "up",
    pygame.K_DOWN: "down",
    pygame.K_RETURN: "accept",
    pygame.K_KP_ENTER: "accept",
    pygame.K_ESCAPE: "back",
    pygame.K_BACKSPACE: "back",
}
BUTTONS = {
    pygame.CONTROLLER_BUTTON_DPAD_UP: "up",
    pygame.CONTROLLER_BUTTON_DPAD_DOWN: "down",
    pygame.CONTROLLER_BUTTON_A: "accept",
    pygame.CONTROLLER_BUTTON_B: "back",
}


def to_event(ev, axis_state: dict) -> str | None:
    """Translate one pygame event into a menu event."""
    if ev.type == pygame.KEYDOWN:
        return KEYS.get(ev.key)
    if ev.type == pygame.CONTROLLERBUTTONDOWN:
        return BUTTONS.get(ev.button)
    if ev.type == pygame.CONTROLLERAXISMOTION and ev.axis == pygame.CONTROLLER_AXIS_LEFTY:
        # One step per push of the stick: fire on crossing the threshold, re-arm at center.
        direction = "down" if ev.value > AXIS_THRESHOLD else "up" if ev.value < -AXIS_THRESHOLD else None
        prev = axis_state.get("lefty")
        axis_state["lefty"] = direction
        return direction if direction and direction != prev else None
    return None


def draw(screen, fonts, menu: Menu, status: str) -> None:
    w, h = screen.get_size()
    screen.fill(BG)
    title = fonts["title"].render("AtriumOS", True, FG)
    screen.blit(title, (w // 2 - title.get_width() // 2, h // 4))
    y = h // 2 - 40
    for i, (label, _cmd) in enumerate(menu.items):
        selected = i == menu.selected
        text = fonts["item"].render(label, True, FG if selected else DIM)
        x = w // 2 - text.get_width() // 2
        if selected:
            pad = 18
            rect = pygame.Rect(x - pad, y - 8, text.get_width() + 2 * pad, text.get_height() + 16)
            pygame.draw.rect(screen, ACCENT, rect, width=3, border_radius=14)
        screen.blit(text, (x, y))
        y += text.get_height() + 28
    hint = fonts["hint"].render(status or "A  Select", True, DIM)
    screen.blit(hint, (w // 2 - hint.get_width() // 2, h - hint.get_height() - 40))
    pygame.display.flip()


def main() -> int:
    pygame.init()
    controller.init()
    pads = [controller.Controller(i) for i in range(controller.get_count())]
    screen = pygame.display.set_mode((0, 0), pygame.FULLSCREEN)
    pygame.mouse.set_visible(False)
    h = screen.get_height()
    fonts = {
        "title": pygame.font.SysFont("sans", max(36, h // 10), bold=True),
        "item": pygame.font.SysFont("sans", max(24, h // 22)),
        "hint": pygame.font.SysFont("sans", max(16, h // 40)),
    }
    menu, status, axis_state = Menu(), "", {}
    clock = pygame.time.Clock()

    while True:
        for ev in pygame.event.get():
            if ev.type == pygame.QUIT:
                return 0
            if ev.type == pygame.CONTROLLERDEVICEADDED:
                pads.append(controller.Controller(ev.device_index))
                continue
            action = to_event(ev, axis_state)
            if action is None:
                continue
            cmd = menu.handle(action)
            if cmd:
                status = "Working…"
                draw(screen, fonts, menu, status)
                result = subprocess.run(cmd, check=False)
                status = "" if result.returncode == 0 else f"That didn't work (code {result.returncode})"
        draw(screen, fonts, menu, status)
        clock.tick(30)


if __name__ == "__main__":
    sys.exit(main())
