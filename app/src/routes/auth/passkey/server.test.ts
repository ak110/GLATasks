import { expect, it, vi } from "vitest";
import { POST } from "./+server";

vi.mock("#lib/server/operations/security.ts", () => ({
  security: { publicPasskey: vi.fn() },
}));

it("壊れたJSONには入力の誤りとして400を返し、障害のログを出さない", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await POST({
    request: new Request("https://example.test/auth/passkey", {
      method: "POST",
      body: "{",
    }),
    cookies: {},
  } as unknown as Parameters<typeof POST>[0]);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: expect.stringContaining("入力内容が不正です"),
  });
  expect(log).not.toHaveBeenCalled();
});
