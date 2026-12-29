import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMutation } from "./useMutation";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("cancels the success timeout on unmount", async () => {
  const { result, unmount } = renderHook(useMutation);
  await act(() => result.current.run("saved", async () => true));
  expect(result.current.success).toBe("saved");
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("gives a repeated success its own three seconds", async () => {
  const { result } = renderHook(useMutation);
  await act(() => result.current.run("saved", async () => true));
  act(() => { vi.advanceTimersByTime(2000); });
  await act(() => result.current.run("saved", async () => true));
  act(() => { vi.advanceTimersByTime(2999); });
  expect(result.current.success).toBe("saved");
  act(() => { vi.advanceTimersByTime(1); });
  expect(result.current.success).toBeNull();
});

it("notifies the caller without arming a timeout if completion follows unmount", async () => {
  const { result, unmount } = renderHook(useMutation);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const onDone = vi.fn();
  let run!: Promise<void>;
  act(() => { run = result.current.run("saved", () => pending, onDone); });
  unmount();
  await act(async () => { finish(); await run; });
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
