import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";

import {
  addTask,
  cleanupTestList,
  createListFromPage,
  expectReachable,
  makeContextOptions,
  requireBoundingBox,
  uniqueTestName,
} from "./helpers/common";
import { expectTabStopsVisible } from "./helpers/focus-visibility";
import {
  getRootOverflow,
  openPage,
  PAGE_NAMES,
  type PageName,
} from "./helpers/page-scroll";

const NARROW = { width: 320, height: 800 };
const DESKTOP = { width: 1280, height: 800 };

function longName(prefix: string): string {
  return `${uniqueTestName(prefix)}_${"W".repeat(60)}`;
}

async function expectFullName(name: Locator, container: Locator) {
  for (const element of [name, container]) {
    const overflow = await element.evaluate(
      (node) => node.scrollWidth - node.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
  const nameBox = await requireBoundingBox(name);
  const containerBox = await requireBoundingBox(container);
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(
    containerBox.x + containerBox.width,
  );
}

async function expectHeaderActionsReachable(
  page: Page,
  current: PageName,
): Promise<void> {
  const header = page.locator("header");
  for (const item of PAGE_NAMES) {
    await expectReachable(page, header.getByTestId(`header-nav-${item}`), {
      focusable: item !== current,
    });
  }
  if (current === "tasks")
    await expectReachable(page, header.getByTestId("search-clear"));
  await expectReachable(page, header.getByTestId("account-menu-toggle"));
  await header.getByTestId("account-menu-toggle").click();
  await expectReachable(page, header.getByTestId("security-link"));
  await expectReachable(
    page,
    header.locator('form[action="/auth/logout"] button'),
  );
  await page.keyboard.press("Escape");
}

test.describe("狭い画面の共通ヘッダー", () => {
  test("Android幅360・390・412pxでヘッダーの主要操作が1行に収まる", async ({
    page,
  }, testInfo) => {
    for (const width of [360, 390, 412]) {
      await page.setViewportSize({ width, height: 800 });
      await openPage(page, "tasks");
      const navigation = await requireBoundingBox(
        page.getByTestId("header-nav-tasks"),
      );
      const account = await requireBoundingBox(
        page.getByTestId("account-menu-toggle"),
      );
      const difference = Math.abs(
        navigation.y + navigation.height / 2 - account.y - account.height / 2,
      );
      console.log("header-row", JSON.stringify({ width, difference }));
      await page.screenshot({
        path: testInfo.outputPath(`header-${width}.png`),
      });
      expect.soft(difference, `width=${width}`).toBeLessThan(2);
      expect
        .soft(await getRootOverflow(page), `width=${width}`)
        .toBeLessThanOrEqual(0);
    }
  });
  test("右端のボタンは、1行に収まらない幅390px未満のタスク画面のほかでは狭めない", async ({
    page,
  }) => {
    for (const [name, width] of [
      ["tasks", 390],
      ["tasks", 412],
      ["timers", 360],
      ["calories", 320],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await openPage(page, name);
      const [navigation, account] = await Promise.all(
        [`header-nav-${name}`, "account-menu-toggle"].map((id) =>
          requireBoundingBox(page.getByTestId(id)),
        ),
      );
      const label = `${name} ${width}px`;
      if (name === "tasks") {
        const clear = await requireBoundingBox(
          page.getByTestId("search-clear"),
        );
        expect.soft(clear.width, label).toBeGreaterThanOrEqual(36);
      }
      expect.soft(account.width, label).toBeGreaterThanOrEqual(36);
      expect
        .soft(
          Math.abs(
            navigation.y +
              navigation.height / 2 -
              account.y -
              account.height / 2,
          ),
          label,
        )
        .toBeLessThan(2);
    }
  });

  for (const viewport of [NARROW, DESKTOP]) {
    test(`${viewport.width}pxの全画面でナビゲーション・設定・ログアウトが画面内で操作でき、本文がヘッダーの下にある`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      for (const name of PAGE_NAMES) {
        await openPage(page, name);
        await expectHeaderActionsReachable(page, name);
        const header = page.locator("header");
        for (const [item, label] of [
          ["tasks", "タスク"],
          ["timers", "タイマー"],
          ["translate", "翻訳"],
          ["calories", "カロリー"],
        ] as const) {
          if (item !== name) {
            await expect(
              header.getByRole("link", { name: label }),
            ).toBeVisible();
          }
        }
        await expect(header.getByTestId("account-menu-toggle")).toBeVisible();
        const headerBox = await requireBoundingBox(page.locator("header"));
        const bodyBox = await requireBoundingBox(
          page.locator("header + *").first(),
        );
        expect(bodyBox.y, name).toBeGreaterThanOrEqual(
          headerBox.y + headerBox.height - 1,
        );
        expect(await getRootOverflow(page), name).toBeLessThanOrEqual(0);
      }
    });
  }

  for (const [name, width] of [
    ["tasks", 320],
    ["tasks", 360],
    ["tasks", 390],
    ["tasks", 412],
    ["timers", 320],
    ["calories", 320],
  ] as const) {
    test(`${name}の${width}pxで、読み込み待機の前後でヘッダーの操作が移動しない`, async ({
      browser,
    }) => {
      const ctx = await browser.newContext(
        makeContextOptions({
          serviceWorkers: "block",
          reducedMotion: "reduce",
        }),
      );
      try {
        const page = await ctx.newPage();
        await page.setViewportSize({ width, height: NARROW.height });
        const gate = Promise.withResolvers<void>();
        const handler = async (route: Route) => {
          await gate.promise;
          await route.continue();
        };
        await page.route("**/api/trpc/**", handler);
        try {
          await page.goto(name === "tasks" ? "/" : `/${name}`);
          const header = page.locator("header");
          const indicator = header.getByTestId("busy-indicator");
          const liveRegion = header.locator("[aria-live='polite']");
          const controls = [
            header,
            header.getByTestId(`header-nav-${name}`),
            header.getByTestId("account-menu-toggle"),
          ];
          if (name === "tasks") {
            const search = header.getByTestId("search-input");
            controls.push(
              search,
              header.getByLabel("表示範囲"),
              header.getByTestId("search-clear"),
            );
            expect(
              (await requireBoundingBox(search)).width,
            ).toBeGreaterThanOrEqual(64);
          }
          await expect(indicator).toBeVisible();
          await expect(indicator).toHaveAttribute("aria-hidden", "true");
          await expect(indicator).toHaveCSS("animation-name", "none");
          await expect(liveRegion).toHaveText("読み込み中");
          await expect(liveRegion.getByText("読み込み中")).toHaveCSS(
            "width",
            "1px",
          );
          await expectHeaderActionsReachable(page, name);
          const before = await Promise.all(controls.map(requireBoundingBox));

          gate.resolve();
          await expect(indicator).toHaveCount(0);
          await expect(liveRegion).toBeEmpty();
          const after = await Promise.all(controls.map(requireBoundingBox));
          expect(after, `${name} ${width}px`).toEqual(before);
        } finally {
          gate.resolve();
          await page.unrouteAll({ behavior: "ignoreErrors" });
        }
      } finally {
        await ctx.close();
      }
    });
  }

  test("タスク画面の検索と表示切替がどの状態でも画面内で操作できる", async ({
    page,
  }) => {
    await page.setViewportSize(NARROW);
    await openPage(page, "tasks");
    const header = page.locator("header");
    const search = header.getByTestId("search-input");
    const showType = header.locator("select");

    await expectReachable(page, showType);
    await expectHeaderActionsReachable(page, "tasks");

    await search.focus();
    await expect(search).toBeFocused();
    await expectReachable(page, showType);
    await expectReachable(page, header.getByTestId("search-clear"));
    await expectReachable(page, search);
    await search.fill("狭い画面の検索");
    await expect(search).toHaveValue("狭い画面の検索");
    await expectHeaderActionsReachable(page, "tasks");

    await search.fill("");
    await expect(search).toHaveValue("");
    await expectHeaderActionsReachable(page, "tasks");

    for (const value of ["archived", "all", "active"]) {
      await showType.selectOption(value);
      await expect(showType).toHaveValue(value);
      await expectHeaderActionsReachable(page, "tasks");
    }
  });
});

test.describe("配置が切り替わる幅の前後", () => {
  test("ナビの名前が出る640pxでも、タスクのほかの画面ではヘッダーが1行に収まる", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 640, height: 800 });
    for (const name of PAGE_NAMES) {
      if (name === "tasks") continue;
      await openPage(page, name);
      const [navigation, account] = await Promise.all(
        [`header-nav-${name}`, "account-menu-toggle"].map((id) =>
          requireBoundingBox(page.getByTestId(id)),
        ),
      );
      expect
        .soft(
          Math.abs(
            navigation.y +
              navigation.height / 2 -
              account.y -
              account.height / 2,
          ),
          name,
        )
        .toBeLessThan(2);
    }
  });

  for (const name of ["translate", "calories"] as const) {
    for (const width of [390, 639, 640, 768, 896]) {
      test(`${name}の${width}pxで、TabとShift+Tabで移った部品が輪まで見える`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 600 });
        await openPage(page, name);
        await expectTabStopsVisible(page, `${name} ${width}px`);
      });
    }
  }

  test("タグと添付が一覧の中でスクロールする件数でも、TabとShift+Tabで移った操作が輪まで見える", async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const listName = uniqueTestName("一覧の輪");
    await openPage(page, "tasks");
    try {
      await createListFromPage(page, listName);
      const form = page.getByTestId("task-add-form");
      await form.locator("textarea").click();
      const tagInput = form.getByTestId("tag-editor-input");
      for (let index = 0; index < 20; index++) {
        await tagInput.fill(`タグの名前${index}`);
        await tagInput.press("Enter");
      }
      const row = await addTask(page, "タグの多いタスク");
      await form.locator("textarea").fill("添付の多いタスク");
      await form.locator('input[type="file"]').setInputFiles(
        Array.from({ length: 6 }, (_, index) => ({
          name: `添付${index}.txt`,
          mimeType: "text/plain",
          buffer: Buffer.from("本文"),
        })),
      );
      await expect(form.getByTestId("tag-editor-candidate")).toHaveCount(20);
      for (const width of [390, 640, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await form.locator("textarea").focus();
        await expectTabStopsVisible(page, `追加欄 ${width}px`);
      }
      await row.getByTestId("task-edit-btn").click();
      await expect(
        page.getByRole("dialog").getByTestId("tag-editor-current"),
      ).toHaveCount(20);
      for (const width of [390, 640, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expectTabStopsVisible(page, `編集 ${width}px`);
      }
      await page.keyboard.press("Escape");
    } finally {
      await cleanupTestList(browser, listName);
    }
  });
});

test.describe("狭い画面の長い名前", () => {
  test("長い名前のタイマーでも名前の全文と操作が画面内にある", async ({
    page,
  }) => {
    await page.setViewportSize(NARROW);
    await openPage(page, "timers");
    const timers = [
      { name: longName("countdown"), ephemeral: false, alarm: false },
      { name: longName("alarm"), ephemeral: false, alarm: true },
      { name: longName("eph-countdown"), ephemeral: true, alarm: false },
      { name: longName("eph-alarm"), ephemeral: true, alarm: true },
      {
        name: `https://example.com/${uniqueTestName("url")}/${"a".repeat(60)}`,
        ephemeral: false,
        alarm: false,
      },
      {
        name: `日本語の通常の名前_${uniqueTestName("ja")}`,
        ephemeral: false,
        alarm: false,
      },
      { name: uniqueTestName("s"), ephemeral: false, alarm: false },
    ];
    const created: Locator[] = [];
    try {
      for (const timer of timers) {
        await page
          .getByTestId(
            timer.ephemeral ? "timer-add-ephemeral-btn" : "timer-add-btn",
          )
          .click();
        await page.getByTestId("timer-name-input").fill(timer.name);
        if (timer.alarm) {
          await page.getByTestId("timer-mode-alarm").click();
          await page.getByTestId("timer-target-time-input").fill("23:59");
        } else {
          await page.getByTestId("timer-base-time-input").fill("00:30:00");
        }
        await Promise.all([
          page.waitForResponse((res) => res.url().includes("/api/trpc")),
          page.getByTestId("timer-submit-btn").click(),
        ]);
        const card = page
          .getByTestId("timer-card")
          .filter({ hasText: timer.name });
        await expect(card).toBeVisible({ timeout: 10_000 });
        created.push(card);
      }

      for (const viewport of [NARROW, DESKTOP]) {
        await page.setViewportSize(viewport);
        await expectReachable(page, page.getByTestId("timer-add-btn"));
        await expectReachable(
          page,
          page.getByTestId("timer-add-ephemeral-btn"),
        );
        for (const card of created) {
          await expectFullName(card.getByTestId("timer-name"), card);
          await expectReachable(page, card.getByTestId("timer-edit-btn"));
          await expectReachable(page, card.getByTestId("timer-delete-btn"));
        }
        const scrollArea = page.getByTestId("page-scroll-area");
        const horizontalOverflow = await scrollArea.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        );
        expect(horizontalOverflow).toBeLessThanOrEqual(0);
      }
    } finally {
      await page.setViewportSize(DESKTOP);
      for (const card of created) {
        await card.getByTestId("timer-delete-btn").click();
        const confirm = page
          .locator('[role="dialog"] button:has-text("削除")')
          .last();
        if (await confirm.isVisible()) await confirm.click();
        await expect(card).toBeHidden({ timeout: 10_000 });
      }
    }
  });

  test("長い名前のリストを選択しても見出しの戻る・非表示が画面内にある", async ({
    page,
    browser,
  }) => {
    const listName = longName("list");
    await page.setViewportSize(DESKTOP);
    await openPage(page, "tasks");
    try {
      await createListFromPage(page, listName);
      await page.setViewportSize(NARROW);
      const heading = page.getByRole("heading", {
        name: listName,
        exact: true,
      });
      await expectFullName(heading, heading.locator("../.."));
      await expectReachable(
        page,
        page.getByRole("button", { name: "リスト一覧に戻る" }),
      );
      await expectReachable(
        page,
        page.getByRole("button", { name: "完了を非表示" }),
      );
    } finally {
      await cleanupTestList(browser, listName);
      await page.setViewportSize(DESKTOP);
      await openPage(page, "tasks");
      await expect(
        page.getByTestId("list-item").filter({ hasText: listName }),
      ).toHaveCount(0);
    }
  });

  test("360x740でタスクの編集を開くと、確定までの全部の操作がスクロールせずに見え、低い画面でも内容欄は10行ある", async ({
    page,
    browser,
  }) => {
    const listName = uniqueTestName("編集の高さ");
    await page.setViewportSize(DESKTOP);
    await openPage(page, "tasks");
    try {
      await createListFromPage(page, listName);
      const row = await addTask(page, uniqueTestName("高さ"));
      await page.setViewportSize({ width: 360, height: 740 });
      await row.getByTestId("task-edit-btn").click();
      const dialog = page.getByRole("dialog", { name: "タスクの編集" });
      for (const target of [
        dialog.getByLabel("内容"),
        dialog.getByLabel("リスト", { exact: true }),
        dialog.getByRole("button", { name: "保存して閉じる" }),
      ]) {
        await expect(target).toBeInViewport({ ratio: 1 });
      }
      for (const name of ["内容", "タグ", "リスト"]) {
        await expect(dialog.getByText(name, { exact: true })).toHaveCount(0);
      }
      await page.setViewportSize({ width: 360, height: 640 });
      const lineHeight = 24;
      expect(
        (await requireBoundingBox(dialog.getByLabel("内容"))).height,
      ).toBeGreaterThanOrEqual(10 * lineHeight);
      await expectReachable(
        page,
        dialog.getByRole("button", { name: "保存して閉じる" }),
      );
      await page.keyboard.press("Escape");
    } finally {
      await cleanupTestList(browser, listName);
    }
  });
});
