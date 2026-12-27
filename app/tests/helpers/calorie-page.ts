import {
  uniqueTestName,
  makeContextOptions,
  requireBoundingBox,
  waitForSuccessfulMutationResponse,
} from "./common";
import {
  expect,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";

export async function openCalories(page: Page): Promise<void> {
  await Promise.all([
    page.goto("/calories"),
    page.waitForResponse((response) => response.url().includes("/api/trpc")),
  ]);
  await expect(
    page.getByRole("heading", { name: "カロリー計算" }),
  ).toBeVisible();
}

// pyfltr: allow-comment — 画面は同時に始まる取得を1つの通信にまとめる。通信ごと失敗させると、日次集計や自動記録の失敗も画面に出る。
export async function replaceRecordsResult(
  route: Route,
  replacement: unknown,
): Promise<void> {
  const procedures = new URL(route.request().url()).pathname
    .slice("/api/trpc/".length)
    .split(",");
  const response = await route.fetch();
  const results = (await response.json()) as unknown[];
  await route.fulfill({
    response,
    json: procedures.map((procedure, index) =>
      procedure === "calories.records" ? replacement : results[index],
    ),
  });
}

export async function expectCalorieRecordPeriod(
  page: Page,
  windowOffset: number,
  requestedAt: number,
  cachedLabel?: string,
): Promise<string> {
  const offsetMinutes = await page.evaluate(
    () => -new Date().getTimezoneOffset(),
  );
  const dayMs = 86_400_000;
  const dateLabel = (millis: number) =>
    new Date(millis).toISOString().slice(0, 10).replaceAll("-", "/");
  const expectedLabel = (timestamp: number) => {
    const clientDay = Math.floor((timestamp + offsetMinutes * 60_000) / dayMs);
    const end = (clientDay - windowOffset * 30) * dayMs;
    return `${dateLabel(end - 29 * dayMs)}〜${dateLabel(end)}`;
  };
  const period = page.getByTestId("calorie-record-period");
  let actual = "";
  await expect(async () => {
    actual = (await period.textContent())?.trim() ?? "";
    const allowed = [expectedLabel(requestedAt), expectedLabel(Date.now())];
    if (cachedLabel !== undefined) allowed.push(cachedLabel);
    expect(allowed).toContain(actual);
  }).toPass({ timeout: 5_000 });
  return actual;
}

export async function addItem(
  page: Page,
  name: string,
  kcal = "100",
): Promise<void> {
  const form = page.locator("#calorie-item-name").locator("..");
  await page.locator("#calorie-item-name").fill(name);
  await page.locator("#calorie-item-kcal").fill(kcal);
  const response = waitForSuccessfulMutationResponse(
    page,
    "calories.createItem",
  );
  await form.getByRole("button", { name: "品目を追加", exact: true }).click();
  await response;
  await expect(
    page.getByTestId("calorie-item-row").filter({ hasText: name }),
  ).toBeVisible();
}

export async function expectLabelPlacement(
  dialog: Locator,
  label: string,
  sideBySide: boolean,
): Promise<void> {
  const labelBox = await requireBoundingBox(
    dialog.locator("label", { hasText: new RegExp(`^${label}$`) }),
  );
  const inputBox = await requireBoundingBox(
    dialog.getByLabel(label, { exact: true }),
  );
  if (sideBySide) {
    expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(inputBox.x);
    const labelCenterY = labelBox.y + labelBox.height / 2;
    expect(labelCenterY).toBeGreaterThan(inputBox.y);
    expect(labelCenterY).toBeLessThan(inputBox.y + inputBox.height);
  } else {
    expect(labelBox.y + labelBox.height).toBeLessThanOrEqual(inputBox.y);
  }
}

export async function openRecordMenu(row: Locator): Promise<void> {
  await row.getByTestId("calorie-record-menu-btn").click();
  await expect(row.getByTestId("calorie-record-menu")).toBeVisible();
}

export async function openItemMenu(row: Locator): Promise<void> {
  await row.getByTestId("calorie-item-menu-btn").click();
  await expect(row.getByTestId("calorie-item-menu")).toBeVisible();
}

export async function createContext(browser: Browser) {
  return browser.newContext(makeContextOptions());
}

export async function openCaloriesAsNewUser(
  browser: Browser,
  options: BrowserContextOptions = {},
) {
  const context = await browser.newContext(
    makeContextOptions({
      storageState: { cookies: [], origins: [] },
      ...options,
    }),
  );
  const page = await context.newPage();
  const userId = `cal${uniqueTestName("e2e").replaceAll("_", "")}${Math.random().toString(36).slice(2, 6)}`;
  await page.goto("/auth/regist_user");
  await page.fill('[name="user_id"]', userId);
  await page.fill('[name="password"]', "e2etestpass123");
  await page.fill('[name="password_confirm"]', "e2etestpass123");
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"), {
    timeout: 30_000,
  });
  await openCalories(page);
  return { context, page };
}

export function confirmedDay(daysAgo: number): string {
  const date = new Date(Date.now() - (4 + daysAgo * 24) * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function bulkCreate(
  page: Page,
  itemName: string,
  fromDaysAgo: number,
  toDaysAgo: number,
): Promise<void> {
  await bulkCreateBetween(
    page,
    itemName,
    confirmedDay(fromDaysAgo),
    confirmedDay(toDaysAgo),
    "12:00",
  );
}

export async function bulkCreateBetween(
  page: Page,
  itemName: string,
  startDate: string,
  endDate: string,
  time: string,
): Promise<void> {
  const createForm = page.getByTestId("calorie-bulk-create-form");
  await createForm.getByLabel("開始日").fill(startDate);
  await createForm.getByLabel("終了日").fill(endDate);
  await createForm.getByLabel("時刻").fill(time);
  await createForm.getByLabel("品目").fill(itemName);
  const response = waitForSuccessfulMutationResponse(
    page,
    "calories.bulkCreateRecords",
  );
  await createForm.getByRole("button", { name: "一括追加" }).click();
  await response;
}

export async function addRecordNow(
  page: Page,
  itemName: string,
): Promise<void> {
  await page.locator("#calorie-record-item").fill(itemName);
  const response = waitForSuccessfulMutationResponse(
    page,
    "calories.createRecord",
  );
  await page
    .locator("#calorie-record-item")
    .locator("xpath=ancestor::form")
    .getByRole("button", { name: "記録を追加", exact: true })
    .click();
  await response;
  await expect(page.locator("#calorie-record-item")).toHaveValue("");
}
