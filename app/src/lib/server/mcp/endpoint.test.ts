import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetProcessState,
  simulateShutdown,
} from "../process-state.test-support";

vi.mock("$app/env", () => ({ building: false }));
vi.mock("../scheduler", () => ({
  startScheduler: vi.fn(),
  stopScheduler: vi.fn(),
}));
vi.mock("../db", () => ({ closeDb: vi.fn() }));
vi.mock("../operations", () => ({ lists: { create: vi.fn() } }));

vi.mock("#lib/server/mcp/oauth.ts", () => ({
  verifyAccessToken: vi.fn(async (token: string) => ({
    userId: token === "other" ? 43 : 42,
    clientId: "client",
    scope: "mcp",
    expiresAt: 1000,
  })),
}));

type Route = typeof import("../../../routes/mcp/+server");

async function loadRoute(): Promise<Route> {
  vi.resetModules();
  return import("../../../routes/mcp/+server");
}

const url = new URL("http://localhost/mcp");

function rpc(
  method: "POST" | "GET" | "DELETE",
  sessionId?: string,
  body?: unknown,
  token = "token",
): Parameters<Route["POST"]>[0] {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept:
      method === "GET"
        ? "text/event-stream"
        : "application/json, text/event-stream",
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const request = new Request(url, init);
  return { request, url } as Parameters<Route["POST"]>[0];
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  },
};

const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });

async function initializeSession(route: Route): Promise<string> {
  const response = await route.POST(rpc("POST", undefined, initialize));
  expect(response.status).toBe(200);
  await response.text();
  const sessionId = response.headers.get("mcp-session-id");
  expect(sessionId).toBeTruthy();
  const initialized = await route.POST(
    rpc("POST", sessionId!, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  );
  expect(initialized.status).toBe(202);
  return sessionId!;
}

describe("MCP sessionのHTTP応答", () => {
  afterEach(async () => {
    const { ownMcpSessions } = await import("./sessions");
    await ownMcpSessions().stop();
    vi.restoreAllMocks();
    forgetProcessState("mcp.sessions", "interval.mcp.sessions.expire");
  });

  it("応答を閉じても実行中のツールを待ち、停止待ちに入った後のツールは開始しない", async () => {
    const { signal, restore } = simulateShutdown();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    try {
      const route = await loadRoute();
      const { init } = await import("../../../hooks.server");
      const { closeDb } = await import("../db");
      const { lists } = await import("../operations");
      vi.mocked(lists.create).mockImplementationOnce(async () => {
        started.resolve();
        await release.promise;
        return { success: true, listId: 1 };
      });
      await init();
      const call = (id: string) =>
        route.POST(
          rpc("POST", id, {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "lists.create", arguments: { title: "仕事" } },
          }),
        );
      const response = await call(await initializeSession(route));
      expect(response.status).toBe(200);
      await started.promise;
      signal("SIGTERM");
      await response.text();
      signal("sveltekit:shutdown");
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closeDb).not.toHaveBeenCalled();
      const late = await call(await initializeSession(route));
      expect(await late.text()).toContain('"isError":true');
      expect(lists.create).toHaveBeenCalledOnce();
      release.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closeDb).toHaveBeenCalledOnce();
    } finally {
      release.resolve();
      restore();
      forgetProcessState("shutdown.mcp.sessions");
    }
  });

  it("初期化を含むPOSTでも未知のsession IDは404を返す", async () => {
    const { POST } = await loadRoute();
    const response = await POST(rpc("POST", "unknown", initialize));
    expect(response.status).toBe(404);
  });

  it("別利用者の要求を未知のセッションとして扱い、作成者の接続を保つ", async () => {
    const route = await loadRoute();
    const id = await initializeSession(route);
    const post = await route.POST(rpc("POST", id, ping(2), "other"));
    expect(post.status).toBe(404);
    const stream = await route.GET(rpc("GET", id, undefined, "other"));
    expect(stream.status).toBe(404);
    const deleted = await route.DELETE(rpc("DELETE", id, undefined, "other"));
    expect(deleted.status).toBe(204);

    const response = await route.POST(rpc("POST", id, ping(3)));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"id":3');
  });

  it("再評価前に初期化したsessionへ、再評価後のPOST・GET・DELETEが届く", async () => {
    const before = await loadRoute();
    const sessionId = await initializeSession(before);

    const after = await loadRoute();
    const pinged = await after.POST(rpc("POST", sessionId, ping(2)));
    expect(pinged.status).toBe(200);
    expect(await pinged.text()).toContain('"id":2');

    const stream = await after.GET(rpc("GET", sessionId));
    expect(stream.status).toBe(200);
    expect(stream.headers.get("Content-Type")).toBe("text/event-stream");
    await stream.body?.cancel();

    const deleted = await after.DELETE(rpc("DELETE", sessionId));
    expect(deleted.status).toBe(200);

    const afterDelete = await before.POST(rpc("POST", sessionId, ping(3)));
    expect(afterDelete.status).toBe(404);
  });
});
