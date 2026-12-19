import { afterEach, expect, it, vi } from "vitest";
import { clampDetector } from "./clamp";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("サイズ通知の中で表示を変えず、破棄後は判定しない", () => {
  vi.useFakeTimers();
  const notify = vi.fn<() => void>();
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify.mockImplementation(callback);
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const node = document.createElement("p");
  const onClamp = vi.fn();
  const action = clampDetector(node, onClamp);
  expect(onClamp.mock.calls).toEqual([[false]]);

  Object.defineProperty(node, "scrollHeight", { value: 100 });
  notify();
  expect(onClamp).toHaveBeenCalledTimes(1);
  vi.advanceTimersToNextFrame();
  expect(onClamp.mock.calls).toEqual([[false], [true]]);

  notify();
  action.destroy();
  vi.advanceTimersToNextFrame();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(onClamp).toHaveBeenCalledTimes(2);
});
