import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetProcessState } from "../process-state.test-support";

type SessionsModule = typeof import("./sessions");

async function loadSessions(): Promise<SessionsModule> {
  vi.resetModules();
  return import("./sessions");
}

const { McpSessions } = await import("./sessions");

function transport(name: string, closed: string[]) {
  return {
    close: async () => {
      closed.push(name);
    },
  };
}

describe("MCP sessionの寿命", () => {
  it("要求で期限を延ばし、24時間無活動の接続だけを閉じる", async () => {
    let now = 0;
    const closed: string[] = [];
    const sessions = new McpSessions(new Map(), () => now);
    sessions.set("idle", 42, transport("idle", closed));
    sessions.set("active", 42, transport("active", closed));
    now = 23 * 60 * 60 * 1000;
    expect(sessions.get("active", 42)).toBeDefined();
    expect(sessions.get("idle", 43)).toBeUndefined();
    sessions.delete("idle", 43);
    now = 24 * 60 * 60 * 1000;
    await sessions.expire();
    expect(sessions.get("idle", 42)).toBeUndefined();
    expect(closed).toEqual(["idle"]);
    expect(sessions.get("active", 42)).toBeDefined();
    now += 24 * 60 * 60 * 1000;
    await sessions.expire();
    expect(closed).toEqual(["idle", "active"]);
  });
});

describe("MCP sessionの同時数の上限", () => {
  it("上限に達したら最後の要求が最も古い接続を閉じて新しい接続を受け付け、既存の接続の更新では閉じない", async () => {
    const { MAX_SESSIONS } = await import("./sessions");
    let now = 0;
    const closed: string[] = [];
    const sessions = new McpSessions(new Map(), () => now);
    for (let i = 0; i < MAX_SESSIONS; i++) {
      now = i;
      sessions.set(`s${i}`, 42, transport(`s${i}`, closed));
    }
    now = MAX_SESSIONS;
    expect(sessions.get("s0", 42)).toBeDefined();
    sessions.set("s1", 42, transport("s1-renewed", closed));
    expect(closed).toEqual([]);

    sessions.set("new", 42, transport("new", closed));
    await Promise.resolve();
    expect(closed).toEqual(["s2"]);
    expect(sessions.get("s2", 42)).toBeUndefined();
    expect(sessions.get("s0", 42)).toBeDefined();
    expect(sessions.get("new", 42)).toBeDefined();
  });
});

describe("MCP sessionの所有と回収周期", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    forgetProcessState("mcp.sessions", "interval.mcp.sessions.expire");
  });

  it("再評価を重ねても同じ表を共有し、無活動のtransportを閉じる", async () => {
    const closed: string[] = [];
    const first = (await loadSessions()).ownMcpSessions<
      ReturnType<typeof transport>
    >();
    first.sessions.set("idle", 42, transport("idle", closed));
    const second = (await loadSessions()).ownMcpSessions<
      ReturnType<typeof transport>
    >();
    const third = (await loadSessions()).ownMcpSessions<
      ReturnType<typeof transport>
    >();
    expect(third.sessions.get("idle", 42)).toBeDefined();

    second.sessions.set("active", 42, transport("active", closed));
    await vi.advanceTimersByTimeAsync(23 * 60 * 60 * 1000);
    expect(third.sessions.get("active", 42)).toBeDefined();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 60_000);
    expect(closed).toEqual(["idle"]);
    expect(first.sessions.get("idle", 42)).toBeUndefined();
    expect(first.sessions.get("active", 42)).toBeDefined();
  });

  it("明示停止は周期を取り消し、保持中のtransportを閉じる", async () => {
    const closed: string[] = [];
    const owner = (await loadSessions()).ownMcpSessions<
      ReturnType<typeof transport>
    >();
    owner.sessions.set("a", 42, transport("a", closed));
    owner.sessions.set("b", 42, transport("b", closed));
    const latest = (await loadSessions()).ownMcpSessions<
      ReturnType<typeof transport>
    >();
    await latest.stop();
    expect(closed).toEqual(["a", "b"]);
    expect(owner.sessions.get("a", 42)).toBeUndefined();
    owner.sessions.set("stopped", 42, transport("stopped", closed));
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(closed).toEqual(["a", "b"]);
  });
});
