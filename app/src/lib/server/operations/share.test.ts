import { describe, expect, it, vi } from "vitest";
import { createTask } from "#lib/server/api/tasks.ts";
import { ApiError } from "../api-errors";

vi.mock("#lib/server/api/tasks.ts", () => ({
  createTask: vi.fn(async () => {
    throw new ApiError("not_found_or_forbidden");
  }),
}));
const { actions } = await import("../../../routes/share/ingest/+page.server");

describe("共有取り込みのエラー", () => {
  it.each([
    { request_id: "invalid", user_id: "42", status: 400 },
    {
      request_id: "dca7d350-1346-46d1-ae1f-ec0930c40d67",
      user_id: "43",
      status: 403,
    },
  ])(
    "不正な操作IDや別ユーザーの再送を拒否する: %o",
    async ({ status, ...fields }) => {
      vi.mocked(createTask).mockClear();
      const request = new Request("http://localhost/share/ingest", {
        method: "POST",
        body: new URLSearchParams({ list_id: "1", text: "追加", ...fields }),
      });
      const response = await actions.default({
        request,
        locals: { user_id: 42 },
      } as Parameters<typeof actions.default>[0]);
      expect(response).toMatchObject({ status });
      expect(createTask).not.toHaveBeenCalled();
    },
  );

  it.each([
    { tags: "{" },
    { tags: JSON.stringify([{ name: "資料", color: "unknown" }]) },
    {
      tags: JSON.stringify(
        Array.from({ length: 33 }, (_, i) => ({
          name: String(i),
          color: "sky",
        })),
      ),
    },
    { kind: "completed" },
  ])("不正な指定は保存前に拒否する: %o", async (fields) => {
    vi.mocked(createTask).mockClear();
    const body = new URLSearchParams({ list_id: "1", text: "追加" });
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    const request = new Request("http://localhost/share/ingest", {
      method: "POST",
      body,
    });
    const response = await actions.default({
      request,
      locals: { user_id: 42 },
    } as Parameters<typeof actions.default>[0]);
    expect(response).toMatchObject({
      status: 400,
      data: { error: "タグとTODOの指定を確認してください。" },
    });
    expect(createTask).not.toHaveBeenCalled();
  });

  it("存在しないリストへの追加はMCPと同じ表示文言を返す", async () => {
    const request = new Request("http://localhost/share/ingest", {
      method: "POST",
      body: new URLSearchParams({ list_id: "999", text: "追加" }),
    });
    const response = await actions.default({
      request,
      locals: { user_id: 42 },
    } as Parameters<typeof actions.default>[0]);
    expect(response).toMatchObject({
      status: 404,
      data: {
        error:
          "対象が見つかりません。一覧を取得し直し（画面では再読み込みし）、存在する対象を指定してください。",
      },
    });
  });
});
