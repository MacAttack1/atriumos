// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import type { Game } from "../../src/shared/types";
import type { Handler } from "../../src/renderer/nav/bind";

const renders = vi.hoisted(() => new Map<string, number>());
vi.mock("../../src/renderer/components/Art", () => ({
  Art: ({ title }: { title: string }) => { renders.set(title, (renders.get(title) ?? 0) + 1); return <span>{title}</span>; },
}));
const { Library } = await import("../../src/renderer/views/Library");

const owned = (i: number): Game => ({ id: `steam:${i}`, store: "steam", appId: String(i), title: `Game ${i}`, installed: false, art: { portrait: "", hero: "" } });
const GAMES = Array.from({ length: 30 }, (_, i) => owned(i + 1));

afterEach(() => { cleanup(); renders.clear(); });

describe("Library with a large owned list (finding 8)", () => {
  it("moving the focus re-renders only the two cards whose focus changed", () => {
    const input = { current: null as Handler | null };
    const onOpen = vi.fn();
    const onConnect = () => {};
    render(<Library input={input} games={GAMES} steam={{ installed: true, signedIn: true, running: true }} lib={null} onOpen={onOpen} onConnect={onConnect} />);
    expect(screen.getAllByTestId("game-card")).toHaveLength(30);
    renders.clear();
    act(() => { input.current!("right"); });
    expect([...renders.values()].reduce((a, b) => a + b, 0)).toBe(2);
    act(() => { input.current!("accept"); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Game 2" }));
  });
});
