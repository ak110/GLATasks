import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SSE_EVENTS } from "#lib/sse-events.ts";
import { ApiError } from "../api-errors";

let preferences: Record<string, unknown> = {};

vi.mock("../api/users", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/users")>();
  return {
    ...actual,
    getUserPreferences: vi.fn(async () => preferences),
    updateUserPreferences: vi.fn(
      async (_userId: number, input: Record<string, unknown>) => {
        preferences = { ...preferences, ...input };
      },
    ),
  };
});

vi.mock("../api/calories-summary", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../api/calories-summary")>();
  return {
    ...actual,
    getCalorieSummary: vi.fn(async () => ({ goalKcal: 1615 })),
  };
});

vi.mock("../api/calories-crud", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/calories-crud")>();
  return {
    ...actual,
    getCalorieRecords: vi.fn(async () => ({
      records: [],
      windowOffset: 2,
      range: {
        start: new Date("2026-10-11T15:00:00.000Z"),
        endExclusive: new Date("2026-11-10T15:00:00.000Z"),
      },
    })),
  };
});

vi.mock("../api/lists", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/lists")>();
  return {
    ...actual,
    mergeLists: vi.fn(async () => {}),
    deleteList: vi.fn(async () => {}),
    listLists: vi.fn(async () => [{ id: 1, title: "仕事" }]),
  };
});

vi.mock("../api/tasks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/tasks")>();
  return {
    ...actual,
    createTask: vi.fn(async () => {
      throw new ApiError("not_found_or_forbidden");
    }),
  };
});

vi.mock("../sse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sse")>();
  return { ...actual, sendEvent: vi.fn() };
});

const { createMcpServer } = await import("./server");
const { getCalorieRecords } = await import("../api/calories-crud");
const { getCalorieSummary } = await import("../api/calories-summary");
const { getUserPreferences, updateUserPreferences } =
  await import("../api/users");
const { listLists } = await import("../api/lists");
const { sendEvent } = await import("../sse");

type ToolKind = "readOnly" | "additive" | "destructive";

const TOOL_CONTRACTS: Record<string, readonly [ToolKind, readonly string[]]> = {
  "lists.list": ["readOnly", ["showType"]],
  "lists.create": ["additive", ["title"]],
  "lists.rename": ["destructive", ["listId", "title"]],
  "lists.delete": ["destructive", ["listId"]],
  "lists.archive": ["destructive", ["listId"]],
  "lists.unarchive": ["destructive", ["listId"]],
  "lists.clear": ["destructive", ["listId"]],
  "lists.merge": ["destructive", ["sourceListId", "targetListId"]],
  "tasks.list": ["readOnly", ["ifModifiedSince", "listId", "showType"]],
  "tasks.listActive": ["readOnly", ["archiveListId", "since"]],
  "tasks.create": ["additive", ["kind", "listId", "tags", "text"]],
  "tasks.update": [
    "destructive",
    [
      "completed",
      "keepOrder",
      "kind",
      "listId",
      "moveTo",
      "status",
      "tags",
      "taskId",
      "text",
    ],
  ],
  "tasks.search": ["readOnly", ["query", "showType"]],
  "tasks.reorder": ["destructive", ["listId", "taskIds"]],
  "timers.list": ["readOnly", []],
  "timers.create": [
    "additive",
    [
      "adjustMinutes",
      "baseSeconds",
      "ephemeral",
      "mode",
      "name",
      "ringSeconds",
      "targetMinutes",
      "tzOffsetMinutes",
    ],
  ],
  "timers.update": [
    "destructive",
    [
      "adjustMinutes",
      "baseSeconds",
      "mode",
      "name",
      "ringSeconds",
      "targetMinutes",
      "timerId",
      "tzOffsetMinutes",
    ],
  ],
  "timers.delete": ["destructive", ["timerId"]],
  "timers.start": ["destructive", ["timerId", "tzOffsetMinutes"]],
  "timers.pause": ["destructive", ["timerId"]],
  "timers.reset": ["destructive", ["timerId", "tzOffsetMinutes"]],
  "timers.adjust": ["destructive", ["minutes", "timerId"]],
  "timers.setTime": [
    "destructive",
    ["seconds", "targetMinutes", "timerId", "tzOffsetMinutes"],
  ],
  "timers.stop": ["destructive", ["runNumber", "startedAt", "timerId"]],
  "timers.reorder": ["destructive", ["timerIds"]],
  "calories.summary": ["readOnly", ["tzOffsetMinutes"]],
  "calories.listRecords": [
    "readOnly",
    ["timeZone", "tzOffsetMinutes", "windowOffset"],
  ],
  "calories.listItems": ["readOnly", []],
  "users.getPreferences": ["readOnly", []],
  "users.updatePreferences": [
    "destructive",
    ["adjustMinutes", "baseSeconds", "calorieGoalKcal", "mode", "ringSeconds"],
  ],
};

const EXPECTED_ANNOTATIONS: Record<ToolKind, Record<string, boolean>> = {
  readOnly: { readOnlyHint: true },
  additive: { readOnlyHint: false, destructiveHint: false },
  destructive: { readOnlyHint: false, destructiveHint: true },
};

const SIBLING_GROUPS = [
  ["tasks.list", "tasks.listActive", "tasks.search"],
  ["lists.archive", "lists.clear", "lists.delete", "lists.merge"],
  [
    "timers.pause",
    "timers.stop",
    "timers.reset",
    "timers.setTime",
    "timers.adjust",
  ],
  ["calories.summary", "calories.listRecords", "calories.listItems"],
] as const;

const MAX_DESCRIPTION_LENGTH = 4096;

const AUTH_INFO: AuthInfo = {
  token: "test-token",
  clientId: "test-client",
  scopes: [],
  extra: { userId: 42 },
};

async function createClient(authInfo?: AuthInfo) {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  if (authInfo) {
    const send = clientTransport.send.bind(clientTransport);
    clientTransport.send = (message, options) =>
      send(message, { ...options, authInfo });
  }
  const server = createMcpServer();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

describe("MCPツール", () => {
  beforeEach(() => {
    preferences = {};
    vi.clearAllMocks();
  });

  it("全ツールが説明・タイトル・注釈・引数説明を公開する", async () => {
    const { client, server } = await createClient();
    try {
      const { tools } = await client.listTools();
      const toolNames = new Set(tools.map((tool) => tool.name));
      expect([...toolNames].sort()).toEqual(Object.keys(TOOL_CONTRACTS).sort());

      const instructions = client.getInstructions() ?? "";
      expect(instructions).not.toBe("");
      expect(instructions.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);

      const namespaces = [
        ...new Set([...toolNames].map((name) => name.split(".")[0])),
      ];
      const toolReference = new RegExp(
        `\\b(?:${namespaces.join("|")})\\.[A-Za-z]+\\b`,
        "g",
      );
      for (const tool of tools) {
        const [kind, properties] = TOOL_CONTRACTS[tool.name];
        const description = tool.description ?? "";
        expect(description, tool.name).not.toBe("");
        expect(description.length, tool.name).toBeLessThanOrEqual(
          MAX_DESCRIPTION_LENGTH,
        );
        expect(tool.title, tool.name).toMatch(/\S/);
        expect(tool.annotations, tool.name).toEqual(EXPECTED_ANNOTATIONS[kind]);
        for (const reference of [
          ...description.matchAll(toolReference),
          ...instructions.matchAll(toolReference),
        ]) {
          expect(toolNames, `${tool.name}: ${reference[0]}`).toContain(
            reference[0],
          );
        }

        const inputProperties = (tool.inputSchema.properties ?? {}) as Record<
          string,
          { description?: string }
        >;
        expect(Object.keys(inputProperties).sort(), tool.name).toEqual(
          [...properties].sort(),
        );
        for (const [property, schema] of Object.entries(inputProperties)) {
          expect(schema.description, `${tool.name}.${property}`).toMatch(/\S/);
        }
      }

      const descriptions = new Map(
        tools.map((tool) => [tool.name, tool.description ?? ""]),
      );
      expect(descriptions.get("timers.adjust")).toContain(
        "元の目標時刻を保って停止",
      );
      for (const group of SIBLING_GROUPS) {
        for (const name of group) {
          for (const sibling of group.filter((other) => other !== name)) {
            expect(descriptions.get(name), name).toContain(sibling);
          }
        }
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("リスト一覧は指定した表示範囲で取得する", async () => {
    const { client, server } = await createClient(AUTH_INFO);
    try {
      const result = await client.callTool({
        name: "lists.list",
        arguments: { showType: "archived" },
      });
      expect(result.isError).toBeFalsy();
      expect(listLists).toHaveBeenCalledWith(42, "archived");
      expect(result.content).toEqual([
        {
          type: "text",
          text: JSON.stringify([{ id: 1, title: "仕事" }], null, 2),
        },
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("認証済み呼び出しは部分更新してSSEを送出する", async () => {
    const authInfo: AuthInfo = {
      token: "test-token",
      clientId: "test-client",
      scopes: [],
      extra: { userId: 42 },
    };
    const { client, server } = await createClient(authInfo);
    try {
      await client.callTool({
        name: "users.updatePreferences",
        arguments: { ringSeconds: 10 },
      });
      await client.callTool({
        name: "users.updatePreferences",
        arguments: { calorieGoalKcal: 1800 },
      });
      expect(updateUserPreferences).toHaveBeenNthCalledWith(1, 42, {
        ringSeconds: 10,
      });
      expect(updateUserPreferences).toHaveBeenNthCalledWith(2, 42, {
        calorieGoalKcal: 1800,
      });
      expect(await getUserPreferences(42)).toEqual({
        ringSeconds: 10,
        calorieGoalKcal: 1800,
      });
      expect(sendEvent).toHaveBeenCalledWith(
        42,
        SSE_EVENTS.usersPreferencesUpdated,
        null,
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("カロリーの集計は認証済み利用者と指定した時差で取得する", async () => {
    const authInfo: AuthInfo = {
      token: "test-token",
      clientId: "test-client",
      scopes: [],
      extra: { userId: 42 },
    };
    const { client, server } = await createClient(authInfo);
    try {
      const result = await client.callTool({
        name: "calories.summary",
        arguments: { tzOffsetMinutes: 540 },
      });
      expect(getCalorieSummary).toHaveBeenCalledWith(42, 540);
      expect(result.content).toEqual([
        { type: "text", text: JSON.stringify({ goalKcal: 1615 }, null, 2) },
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("カロリー記録の取得はWeb専用の期間をMCP出力に含めない", async () => {
    const { client, server } = await createClient({
      token: "test-token",
      clientId: "test-client",
      scopes: [],
      extra: { userId: 42 },
    });
    try {
      const input = { tzOffsetMinutes: 540, windowOffset: 2 };
      const result = await client.callTool({
        name: "calories.listRecords",
        arguments: input,
      });
      expect(getCalorieRecords).toHaveBeenCalledWith(42, input);
      expect(result.content).toEqual([
        {
          type: "text",
          text: JSON.stringify({ records: [], windowOffset: 2 }, null, 2),
        },
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("認証なしではハンドラーへ到達せずエラー結果を返す", async () => {
    const { client, server } = await createClient();
    try {
      const result = await client.callTool({
        name: "users.updatePreferences",
        arguments: { calorieGoalKcal: 1800 },
      });
      expect(result.isError).toBe(true);
      expect(updateUserPreferences).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it.each([
    {
      label: "統合はリスト・タスク・定期TODO",
      name: "lists.merge",
      args: { sourceListId: 1, targetListId: 2 },
      events: [
        SSE_EVENTS.listsUpdated,
        SSE_EVENTS.tasksUpdated,
        SSE_EVENTS.schedulesUpdated,
      ],
    },
    {
      label: "削除はリスト・定期TODO",
      name: "lists.delete",
      args: { listId: 1 },
      events: [SSE_EVENTS.listsUpdated, SSE_EVENTS.schedulesUpdated],
    },
  ])(
    "リストの操作が変える資源をすべて通知する（$label）",
    async ({ name, args, events }) => {
      vi.mocked(sendEvent).mockClear();
      const { client, server } = await createClient({
        token: "test-token",
        clientId: "test-client",
        scopes: [],
        extra: { userId: 42 },
      });
      try {
        await client.callTool({ name, arguments: args });
        expect(vi.mocked(sendEvent).mock.calls).toEqual(
          events.map((event) => [42, event, null]),
        );
      } finally {
        await client.close();
        await server.close();
      }
    },
  );

  it("存在しないリストへの追加は内部識別子を公開せず表示文言を返す", async () => {
    const { client, server } = await createClient({
      token: "test-token",
      clientId: "test-client",
      scopes: [],
      extra: { userId: 42 },
    });
    try {
      const result = await client.callTool({
        name: "tasks.create",
        arguments: { listId: 999, text: "追加" },
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        {
          type: "text",
          text: JSON.stringify(
            {
              error:
                "対象が見つかりません。一覧を取得し直し（画面では再読み込みし）、存在する対象を指定してください。",
            },
            null,
            2,
          ),
        },
      ]);
      expect(sendEvent).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
