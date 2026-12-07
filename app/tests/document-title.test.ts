import { expect, test } from "@playwright/test";

const signedInPages = [
  ["/", "タスク - GLATasks"],
  ["/timers", "タイマー - GLATasks"],
  ["/translate", "翻訳 - GLATasks"],
  ["/calories", "カロリー - GLATasks"],
  ["/account/security", "アカウント設定 - GLATasks"],
  ["/share/ingest", "タスクを追加 - GLATasks"],
  ["/oauth/authorize", "認可リクエストエラー - GLATasks"],
  ["/no-such-page", "エラー 404 - GLATasks"],
] as const;

const signedOutPages = [
  ["/auth/login", "ログイン - GLATasks"],
  ["/auth/recover", "アカウントの復旧 - GLATasks"],
  ["/auth/regist_user", "ユーザー登録 - GLATasks"],
] as const;

test("ログイン後の各画面とエラー表示が画面名を含む題名を持つ", async ({
  page,
}) => {
  for (const [path, title] of signedInPages) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(title);
  }
  await page.goto("/");
  await expect(page.locator("header").first()).toHaveCSS("z-index", "10");
  await page.goto("/no-such-page");
  await page.getByRole("link", { name: "タスク画面へ戻る" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test.describe("未認証", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("認証画面が画面名を含む題名を持つ", async ({ page }) => {
    for (const [path, title] of signedOutPages) {
      await page.goto(path);
      await expect(page, path).toHaveTitle(title);
    }
  });
});

test("画面ごとの題名が互いに異なる", () => {
  const titles = [...signedInPages, ...signedOutPages].map(([, t]) => t);
  expect(new Set(titles).size).toBe(titles.length);
});

test("オフライン画面は埋め込んだファビコンと見出しの色を持つ", async ({
  page,
}) => {
  await page.route("**/healthcheck", (route) => route.abort());
  await page.goto("/offline.html");
  await expect(page).toHaveTitle("GLATasks(オフライン)");
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(icon).toMatch(/^data:image\/png;base64,/);
  const decoded = await page.evaluate(async (href) => {
    const img = new Image();
    img.src = href;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }, icon!);
  expect(decoded).toEqual([32, 32]);
  await expect(
    page.getByRole("heading", { name: "You are offline" }),
  ).toHaveCSS("color", "rgb(55, 63, 255)");
});
