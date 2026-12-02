import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetProcessState } from "../process-state.test-support";

type RegisterRoute = typeof import("../../../routes/oauth/register/+server");

const metadata = {
  redirect_uris: ["https://client.example/callback"],
  token_endpoint_auth_method: "none",
};

let directory: string;
let clientsPath: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "glatasks-registration-"),
  );
  clientsPath = path.join(directory, ".mcp_clients.json");
  vi.stubEnv("DATA_DIR", directory);
  vi.stubEnv("DATABASE_URL", "mysql://test:test@localhost/test");
  vi.useFakeTimers({ toFake: ["performance"] });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  forgetProcessState("oauth.clients", "oauth.registrationAdmission");
  vi.resetModules();
  await fs.rm(directory, { recursive: true, force: true });
});

async function loadRoute(): Promise<RegisterRoute> {
  return import("../../../routes/oauth/register/+server");
}

function post(route: RegisterRoute, clientName = "client") {
  const request = new Request("http://localhost/oauth/register", {
    method: "POST",
    body: JSON.stringify({ ...metadata, client_name: clientName }),
  });
  return route.POST({ request } as Parameters<RegisterRoute["POST"]>[0]);
}

describe("POST /oauth/register", () => {
  it("同時登録は成功応答を受け取った時点でそれぞれファイルに残る", async () => {
    const route = await loadRoute();
    const persist = async (name: string) => {
      const response = await post(route, name);
      expect(response.status).toBe(201);
      const client = await response.json();
      const file = JSON.parse(await fs.readFile(clientsPath, "utf8"));
      expect(file).toContainEqual(client);
      return client;
    };

    const clients = await Promise.all([persist("A"), persist("B")]);
    expect(clients[0].client_id).not.toBe(clients[1].client_id);
    expect(JSON.parse(await fs.readFile(clientsPath, "utf8"))).toEqual(
      expect.arrayContaining(clients),
    );
  });

  it("1枠に同時登録しても既存レコードを残して総量上限で止まる", async () => {
    const existing = Array.from({ length: 999 }, (_, index) => ({
      ...metadata,
      client_id: String(index),
      client_id_issued_at: 1,
      grant_types: ["authorization_code"],
      response_types: ["code"],
    }));
    await fs.writeFile(clientsPath, JSON.stringify(existing));

    const route = await loadRoute();
    const responses = await Promise.all([post(route, "A"), post(route, "B")]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 503,
    ]);
    const accepted = await responses
      .find((response) => response.status === 201)!
      .json();
    expect(JSON.parse(await fs.readFile(clientsPath, "utf8"))).toEqual([
      ...existing,
      accepted,
    ]);
    const { getClient } = await import("./store");
    expect(await getClient("0")).toEqual(existing[0]);
    expect(await getClient(accepted.client_id)).toEqual(accepted);
  });

  it("頻度上限を再評価後も維持し、窓が終わると受付を再開する", async () => {
    const route = await loadRoute();
    for (let index = 0; index < 8; index++)
      expect((await post(route)).status).toBe(201);

    vi.resetModules();
    const reloaded = await loadRoute();
    vi.advanceTimersByTime(59_000);
    const rejected = await post(reloaded);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("Retry-After")).toBe("1");
    expect(JSON.parse(await fs.readFile(clientsPath, "utf8"))).toHaveLength(8);

    vi.advanceTimersByTime(1000);
    expect((await post(reloaded)).status).toBe(201);
  });

  it("頻度の窓を越えても処理中の要求が残る間は受け付け数を増やさない", async () => {
    const route = await loadRoute();
    const pending = Promise.all(
      Array.from({ length: 8 }, (_, index) => post(route, String(index))),
    );
    try {
      vi.advanceTimersByTime(60_000);
      expect((await post(route)).status).toBe(429);
    } finally {
      expect((await pending).map((response) => response.status)).toEqual(
        Array(8).fill(201),
      );
    }
    expect((await post(route)).status).toBe(201);
  });

  it("本文のバイト上限を超えるメタデータを登録しない", async () => {
    expect((await post(await loadRoute(), "あ".repeat(5500))).status).toBe(413);
    await expect(fs.stat(clientsPath)).rejects.toHaveProperty("code", "ENOENT");
  });

  it("保存できない要求は成功せず、保存先の回復後に再び登録できる", async () => {
    const route = await loadRoute();
    const initial = await (await post(route, "既存")).json();
    const blockedTemp = clientsPath + ".tmp";
    await fs.mkdir(blockedTemp);
    try {
      await expect(post(route, "保存失敗")).rejects.toBeInstanceOf(Error);
      expect(JSON.parse(await fs.readFile(clientsPath, "utf8"))).toEqual([
        initial,
      ]);
    } finally {
      await fs.rmdir(blockedTemp);
    }
    const next = await post(route, "回復後");
    expect(next.status).toBe(201);
    expect(JSON.parse(await fs.readFile(clientsPath, "utf8"))).toEqual([
      initial,
      await next.json(),
    ]);
  });
});
