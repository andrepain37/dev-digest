import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useRunEvents } from "./reviews";

vi.mock("../toast", () => ({ notify: { error: vi.fn() } }));

class Stream extends EventTarget {
  static sources: Stream[] = [];
  constructor() {
    super();
    Stream.sources.push(this);
  }
  close = vi.fn();
  onerror?: (event: Event) => void;
  onopen?: () => void;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Stream.sources = [];
});

it("replays without duplicates after disconnect and refreshes each completed agent", () => {
  vi.stubGlobal("EventSource", Stream);
  const done = vi.fn();
  const { result } = renderHook(() => useRunEvents(["a", "b"], done));
  const [a, b] = Stream.sources;
  if (!a || !b) throw new Error("Expected two agent streams");
  const message = new MessageEvent("info", { data: JSON.stringify({ runId: "a", seq: 1, msg: "Starting" }) });
  act(() => {
    a.dispatchEvent(message);
    a.onerror?.(new Event("error"));
  });
  expect(result.current.offline).toEqual(["a"]);
  expect(done).not.toHaveBeenCalled();
  act(() => {
    a.onopen?.();
    a.dispatchEvent(message);
    a.dispatchEvent(new Event("done"));
  });
  expect(result.current.offline).toEqual([]);
  expect(result.current.events).toHaveLength(1);
  expect(result.current.running).toBe(true);
  expect(done).toHaveBeenCalledOnce();
  act(() => { b.dispatchEvent(new Event("done")); });
  expect(result.current.running).toBe(false);
  expect(done).toHaveBeenCalledTimes(2);
});
