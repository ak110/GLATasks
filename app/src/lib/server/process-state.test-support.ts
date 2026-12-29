import { expect, vi } from "vitest";

export function simulateShutdown() {
  vi.stubEnv("PROD", true);
  const once = vi.spyOn(process, "once");
  const events = ["SIGINT", "SIGTERM", "sveltekit:shutdown"];
  return {
    signal(name: string) {
      const listeners = once.mock.calls.filter(([event]) => event === name);
      expect(listeners.length).toBeGreaterThan(0);
      for (const [, listener] of listeners) (listener as () => void)();
    },
    restore() {
      for (const [event, listener] of once.mock.calls) {
        if (events.includes(String(event)))
          process.removeListener(event, listener as () => void);
      }
      once.mockRestore();
      vi.unstubAllEnvs();
      forgetProcessState("shutdown.scheduler", "shutdown.sse", "sse");
    },
  };
}

// pyfltr: allow-comment — モジュール再評価を試すケース内で状態を共有し、ケース間で分離する。
// pyfltr: allow-comment — 周期処理は削除前に停止するか、テストの仮想時計で取り消す。
export function forgetProcessState(...names: string[]): void {
  for (const name of names)
    Reflect.deleteProperty(
      globalThis,
      Symbol.for(`glatasks.server.state.${name}`),
    );
}
