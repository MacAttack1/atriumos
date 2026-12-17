// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import { createRef } from "react";
import { Downloads } from "../../src/renderer/views/Downloads";
import type { DownloadsSnapshot, Game } from "../../src/shared/types";
import type { Handler } from "../../src/renderer/nav/bind";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const game: Game = { id: "steam:70", store: "steam", appId: "70", title: "Aardvark Quest", installed: false,
  art: { portrait: "file:///art/70p.jpg", hero: "file:///art/70h.jpg" } };
const active = { gameId: "steam:70", store: "steam" as const, title: "Aardvark Quest", state: "downloading" as const,
  bytesDone: 12.3 * GIB, bytesTotal: 40.1 * GIB, bytesPerSec: 24 * MIB };

const flush = () => act(async () => { await Promise.resolve(); });
const setup = (snap: DownloadsSnapshot, games: Game[] = [game]) => {
  const load = vi.fn(async () => snap);
  const input = createRef<Handler | null>() as { current: Handler | null };
  const r = render(<Downloads input={input} games={games} load={load} />);
  return { load, input, ...r };
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Downloads", () => {
  it("shows progress, size and speed for the active download", async () => {
    setup({ items: [active], drives: [] });
    await screen.findByText("Aardvark Quest");
    expect(screen.getByText(/12\.3 GB of 40\.1 GB/)).toBeTruthy();
    expect(screen.getByText(/24\.0 MB\/s/)).toBeTruthy();
    expect(screen.getByText(/about 20 min/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("31");
    expect(screen.getByText("Steam manages this download")).toBeTruthy();
  });

  it("shows free space per drive", async () => {
    setup({ items: [], drives: [{ path: "/", label: "Internal storage", freeBytes: 312 * GIB, totalBytes: 476 * GIB }] });
    await screen.findByText("Internal storage — 312 GB free of 476 GB");
  });

  it("empty state", async () => {
    setup({ items: [], drives: [] });
    await screen.findByText("No downloads right now.");
  });

  it("polls only while visible", async () => {
    vi.useFakeTimers();
    const { load, unmount } = setup({ items: [active], drives: [] });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(load).toHaveBeenCalledTimes(4);
    unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("keeps the last snapshot when a poll fails and swallows input", async () => {
    vi.useFakeTimers();
    const load = vi.fn<() => Promise<DownloadsSnapshot>>().mockResolvedValueOnce({ items: [active], drives: [] }).mockRejectedValue(new Error("x"));
    const input = { current: null as Handler | null };
    render(<Downloads input={input} games={[game]} load={load} />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByText("Aardvark Quest")).toBeTruthy();
    expect(input.current!("accept")).toBe(true);
  });

  it("lists queued and finished items below the active one", async () => {
    setup({ drives: [], items: [
      { ...active, gameId: "steam:1", title: "Done Game", state: "done", bytesDone: GIB, bytesTotal: GIB, bytesPerSec: null },
      { ...active, gameId: "steam:2", title: "Next Game", state: "queued", bytesDone: 0, bytesPerSec: null },
      active,
    ] });
    await screen.findByRole("heading", { name: "Finished" });
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(["Aardvark Quest", "Next Game", "Done Game"]);
  });
});
