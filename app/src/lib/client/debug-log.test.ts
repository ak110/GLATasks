import { describe, it, expect, vi, afterEach } from "vitest";
import { debugLog } from "#lib/client/debug-log.ts";

describe("debugLog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("本番では付随データの有無にかかわらず出力しない", () => {
    vi.stubEnv("DEV", false);
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    debugLog("sse", "connected");
    debugLog("sync", "tasks", { fromOwnTab: false });
    expect(spy).not.toHaveBeenCalled();
  });

  it("付随データ無しではラベルのみを console.debug へ渡す", () => {
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    debugLog("sse", "connected");
    expect(spy).toHaveBeenCalledExactlyOnceWith("[glatasks:sse] connected");
  });

  it("付随データ有りではラベルと付随データを console.debug へ渡す", () => {
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    debugLog("sync", "tasks", { fromOwnTab: false });
    expect(spy).toHaveBeenCalledExactlyOnceWith("[glatasks:sync] tasks", {
      fromOwnTab: false,
    });
  });
});
