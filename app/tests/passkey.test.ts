import { expect, test } from "@playwright/test";
import type { Browser, CDPSession, Page } from "@playwright/test";
import {
  isTrpcUrl,
  requireBoundingBox,
  makeContextOptions,
  uniqueTestName,
  waitForSuccessfulMutationResponse,
} from "./helpers/common.ts";
import { expectGroupsReadable } from "./helpers/grouping.ts";

async function virtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const result = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, id: result.authenticatorId };
}
async function codes(page: Page, checkRefresh = false) {
  const text = await page
    .getByTestId("recovery-codes")
    .locator("pre")
    .innerText();
  await page.getByTestId("codes-saved").check();
  if (checkRefresh) {
    const gate = Promise.withResolvers<void>();
    const list = (url: URL) => isTrpcUrl(url.href, "security.list");
    await page.route(list, async (route) => {
      await gate.promise;
      await route.continue();
    });
    try {
      const request = page.waitForRequest((r) => list(new URL(r.url())));
      await page.getByTestId("codes-continue").press("Enter");
      await request;
      const add = page.getByTestId("passkey-add");
      await expect(add).toBeFocused();
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
    } finally {
      gate.resolve();
      await expect(page.getByTestId("passkey-add")).toBeEnabled();
      await page.unroute(list);
    }
  } else await page.getByTestId("codes-continue").click();
  await expect(page.getByTestId("recovery-codes")).toHaveCount(0);
  return text.split("\n");
}
async function whenReady<T>(page: Page, move: () => Promise<T>): Promise<T> {
  const [result] = await Promise.all([
    move(),
    page.waitForResponse((response) => response.url().includes("/api/trpc")),
  ]);
  return result;
}
async function confirmDialog(page: Page, title: string, button: string) {
  await page
    .getByRole("dialog", { name: title })
    .getByRole("button", { name: button })
    .click();
}
async function verifyWithPasskey(page: Page) {
  await page.getByTestId("verification-method-passkey").check();
  await page.getByTestId("verification-submit").click();
}
async function securityOperation(
  page: Page,
  testId: string,
  verify?: () => Promise<void>,
) {
  const response = waitForSuccessfulMutationResponse(page, "security.manage");
  await page.getByTestId(testId).click();
  if (testId === "codes-reissue")
    await confirmDialog(page, "復旧コードの再発行", "再発行");
  if (verify) await verify();
  else await expect(page.getByTestId("verification-dialog")).toHaveCount(0);
  await response;
  await expect(page.getByTestId(testId)).toBeEnabled();
  if (testId === "codes-reissue" || testId === "password-disable") {
    await expect(page.getByTestId("recovery-codes")).toBeInViewport();
    await expect(
      page.getByTestId("recovery-codes").locator(".."),
    ).toBeFocused();
  }
}
async function logout(page: Page) {
  await page.getByTestId("account-menu-toggle").click();
  await page.getByTestId("account-logout").click();
  await expect(page).toHaveURL(/\/auth\/login/);
}
async function credentials(cdp: CDPSession, id: string) {
  return (await cdp.send("WebAuthn.getCredentials", { authenticatorId: id }))
    .credentials;
}

for (const focusedField of ["名前欄", "パスワード欄", "送信中の保存ボタン"]) {
  test(`パスキー: 別タブの追加・名前変更・削除を反映し、編集中の入力を保つ (${focusedField})`, async ({
    browser,
  }, testInfo) => {
    const context = await freshContext(browser);
    try {
      const actor = await context.newPage();
      await registerWithPassword(
        actor,
        testUserName("passkeysync"),
        "passkey-test-password-123",
      );

      const observer = await context.newPage();
      for (const page of [actor, observer]) {
        await Promise.all([
          page.waitForResponse((res) => isTrpcUrl(res.url(), "security.list")),
          page.goto("/account/security"),
        ]);
      }
      const fullPageDataRequests: string[] = [];
      observer.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (path === "/account/security/__data.json")
          fullPageDataRequests.push(path);
      });

      const passwordDraft = observer.getByTestId("new-password");
      await passwordDraft.fill("保存前のパスワード");
      await actor.bringToFront();
      await virtualAuthenticator(actor);
      await actor.getByTestId("passkey-add").click();
      const rows = observer.getByTestId("passkey-row");
      await expect(rows).toHaveCount(1);
      await expect(passwordDraft).toHaveValue("保存前のパスワード");
      await expect(observer.getByTestId("passkey-name")).toHaveText("Chrome");

      await actor.getByTestId("passkey-rename").click();
      await actor.getByTestId("passkey-name-input").fill("別タブで変更");
      const input = actor.getByTestId("passkey-name-input");
      const save = actor.getByTestId("passkey-name-save");
      const enter = focusedField === "名前欄";
      const release = Promise.withResolvers<void>();
      let requests = 0;
      const matches = (url: URL) => isTrpcUrl(url.href, "security.manage");
      await actor.route(matches, async (route) => {
        requests++;
        await release.promise;
        await route.continue();
      });
      const position = await requireBoundingBox(save);
      try {
        if (enter) await input.press("Enter");
        else await save.click();
        const indicator = actor
          .getByRole("dialog")
          .getByTestId("busy-indicator");
        await expect(indicator).toBeVisible();
        await expect(actor.getByTestId("busy-indicator")).toHaveCount(1);
        await actor.screenshot({ path: testInfo.outputPath("rename.png") });
        await expect(enter ? input : save).toBeFocused();
        expect(await requireBoundingBox(save)).toEqual(position);
        expect((await requireBoundingBox(indicator)).y).toBeLessThan(
          position.y,
        );
        await actor.keyboard.press("Enter");
        if (!enter) await expect(save).toHaveCSS("opacity", "1");
      } finally {
        release.resolve();
      }
      await expect(observer.getByTestId("passkey-name")).toHaveText(
        "別タブで変更",
      );

      await actor.unroute(matches);
      expect(requests).toBe(1);
      const nameDraft = observer.getByTestId("passkey-name-input");
      const saving = focusedField === "送信中の保存ボタン";
      const renames = focusedField !== "パスワード欄";
      const focused = renames ? nameDraft : passwordDraft;
      if (renames) {
        await observer.getByTestId("passkey-rename").click();
        await nameDraft.fill("保存前のパスキー名");
      }
      await focused.focus();
      const resume = Promise.withResolvers<void>();
      let submissions = 0;
      const observerSave = observer.getByTestId("passkey-name-save");
      try {
        if (saving) {
          await observer.route(matches, async (route) => {
            submissions++;
            await resume.promise;
            await route.continue();
          });
          await observerSave.click();
          await expect.poll(() => submissions).toBe(1);
          await expect(observerSave).toBeFocused();
        }
        await actor.getByTestId("passkey-delete").click();
        await confirmDialog(actor, "パスキーの削除", "削除");
        await expect(rows).toHaveCount(0);
        expect(fullPageDataRequests).toEqual([]);
        if (saving) {
          await expect(observerSave).toHaveJSProperty("disabled", true);
          await expect(nameDraft).toBeFocused();
          await observer.screenshot({
            path: testInfo.outputPath("removed.png"),
          });
        }
      } finally {
        resume.resolve();
      }
      if (saving) {
        await expect(nameDraft).toBeEditable();
        await expect(nameDraft).toBeFocused();
        await nameDraft.press("Enter");
        expect(submissions).toBe(1);
      }
      await expect(passwordDraft).toHaveValue("保存前のパスワード");
      await expect(focused).toBeFocused();
      if (renames) {
        await expect(nameDraft).toHaveValue("保存前のパスキー名");
        await expect(observer.getByTestId("passkey-name-save")).toBeDisabled();
        await expect(
          observer
            .getByRole("status")
            .filter({ hasText: "編集中のパスキーは削除されました。" }),
        ).toContainText("キャンセル");
        await expectGroupsReadable(observer, "削除されたパスキーの名前の変更");
        await observer.getByTestId("passkey-name-cancel").click();
        await expect(nameDraft).toHaveCount(0);
        await expect(observer.getByTestId("passkey-add")).toBeFocused();
      }
      if (!saving) expect(fullPageDataRequests).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test("パスキー: パスワードアカウントの初回追加は認証getなしで登録createを呼ぶ", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
  try {
    const page = await context.newPage();
    const auth = await virtualAuthenticator(page);
    await page.clock.install();
    await page.addInitScript(() => {
      const calls: string[] = [];
      Object.defineProperty(window, "webauthnCalls", { value: calls });
      const get = CredentialsContainer.prototype.get;
      const create = CredentialsContainer.prototype.create;
      CredentialsContainer.prototype.get = function (options) {
        calls.push("get");
        return get.call(this, options);
      };
      CredentialsContainer.prototype.create = function (options) {
        calls.push("create");
        return create.call(this, options);
      };
    });
    const user = uniqueTestName("password")
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 32);
    const password = "passkey-test-password-123";
    await page.goto("/auth/regist_user");
    await page.locator('[name="user_id"]').fill(user);
    await page.locator('[name="password"]').fill(password);
    await page.locator('[name="password_confirm"]').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await page.goto("/account/security");
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    await page.screenshot({
      path: testInfo.outputPath("security-desktop.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.screenshot({
      path: testInfo.outputPath("security-360.png"),
      fullPage: true,
    });
    await page.getByTestId("account-menu-toggle").click();
    await page.screenshot({
      path: testInfo.outputPath("account-menu-360.png"),
    });
    await page.keyboard.press("Escape");
    const currentPassword = page.getByTestId("current-password");
    const dialog = page.getByTestId("verification-dialog");
    await page.getByTestId("new-password").fill("mismatch-password-1");
    await page.getByTestId("new-password-confirm").fill("mismatch-password-2");
    await page.getByTestId("password-set").click();
    await expect(page.getByTestId("new-password-error")).toBeVisible();
    await expect(page.getByTestId("new-password-confirm")).toBeFocused();
    await expect(page.getByTestId("password-set")).toHaveText(
      "パスワードを変更",
    );
    await page.getByTestId("new-password").fill("");
    await page.getByTestId("new-password-confirm").fill("");
    await expect(page.getByTestId("new-password-error")).toHaveCount(0);
    await expect(page.getByTestId("new-key-name")).toHaveCount(0);
    const add = page.getByTestId("passkey-add");
    const begin = Promise.withResolvers<void>();
    const manage = (url: URL) => isTrpcUrl(url.href, "security.manage");
    let requests = 0;
    await page.route(manage, async (route) => {
      requests++;
      await begin.promise;
      await route.continue();
    });
    try {
      await add.press("Enter");
      await expect(page.getByTestId("busy-indicator")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("passkey-focus.png") });
      await expect(add).toBeFocused();
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
    } finally {
      begin.resolve();
    }
    await expect(dialog).toHaveCount(0);
    const calls = () =>
      page.evaluate(
        () => (window as unknown as { webauthnCalls: string[] }).webauthnCalls,
      );
    await expect.poll(async () => (await calls()).length).toBeGreaterThan(0);
    const observed = await calls();
    console.log("webauthn-calls", JSON.stringify(observed));
    await testInfo.attach("webauthn-calls", {
      body: JSON.stringify(observed),
      contentType: "application/json",
    });
    expect(observed).toEqual(["create"]);
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    await expect(page.getByTestId("passkey-name")).toHaveText("Chrome");
    await expect(page.getByRole("status")).toHaveText(
      "パスキーを追加しました。",
    );
    await expect(page.getByTestId("passkey-add")).toBeEnabled();
    await page.unroute(manage);
    expect(requests).toBe(2);
    await page.clock.fastForward(900_001);
    await expect(currentPassword).toHaveCount(0);
    await page.getByTestId("passkey-add").click();
    await expect(dialog).toBeVisible();
    await expect(currentPassword).toBeVisible();
    await expect(
      page.getByTestId("verification-method-password"),
    ).toBeChecked();
    await page.screenshot({
      path: testInfo.outputPath("security-expired-360.png"),
      fullPage: true,
    });
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("passkey-add")).toBeEnabled();
    expect(await calls()).toEqual(["create"]);
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    await page.getByTestId("passkey-add").click();
    await currentPassword.fill("incorrect-password");
    const method = page.getByTestId("verification-method-password");
    const release = Promise.withResolvers<void>();
    await page.route(
      (url) => isTrpcUrl(url.href, "security.manage"),
      async (route) => {
        await release.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await method.press("Enter");
      await expect(dialog.getByTestId("busy-indicator")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("verify.png") });
      await expect(page.getByTestId("busy-indicator")).toHaveCount(1);
      const confirm = dialog.getByTestId("verification-submit");
      await expect(confirm).toBeFocused();
      await expect(confirm).toHaveCSS("opacity", "1");
    } finally {
      release.resolve();
    }
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("busy-indicator")).toHaveCount(0);
    expect(await calls()).toEqual(["create"]);
    await page.screenshot({
      path: testInfo.outputPath("security-error-360.png"),
      fullPage: true,
    });
    await auth.cdp.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: auth.id,
    });
    const second = await virtualAuthenticator(page);
    await currentPassword.fill(password);
    await page.getByTestId("verification-submit").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("passkey-row")).toHaveCount(2);
    console.log("webauthn-calls-after-expiry", JSON.stringify(await calls()));
    expect(await calls()).toEqual(["create", "create"]);
    await expect(page.getByTestId("passkey-add")).toBeEnabled();
    await page.clock.fastForward(900_001);
    await securityOperation(page, "codes-reissue", () =>
      verifyWithPasskey(page),
    );
    await codes(page);
    expect(await calls()).toEqual(["create", "create", "get"]);
    await securityOperation(page, "password-disable", () =>
      verifyWithPasskey(page),
    );
    await page.clock.fastForward(900_001);
    await page.getByTestId("codes-reissue").click();
    await confirmDialog(page, "復旧コードの再発行", "再発行");
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("codes-reissue")).toBeEnabled();
    await codes(page);
    await expect(page.getByRole("status")).toHaveText(
      "パスワードを無効化しました。パスキーでログインしてください。",
    );
    await expect(page.getByTestId("password-status")).toHaveText(
      "パスワードは設定されていません。パスキーでログインします。",
    );
    await expect(page.getByTestId("passkey-add")).toBeEnabled();
    await page.clock.fastForward(900_001);
    const beforePassword = await calls();
    await page.getByTestId("new-password").fill(password);
    await page.getByTestId("new-password-confirm").fill(password);
    await securityOperation(page, "password-set", async () => {
      await expect(dialog).toBeVisible();
      await expect(currentPassword).toHaveCount(0);
      await expect(page.getByTestId("verification-method-passkey")).toHaveCount(
        0,
      );
      await page.getByTestId("verification-submit").click();
    });
    expect(await calls()).toEqual([...beforePassword, "get"]);
    await expect(page.getByRole("status")).toHaveText(
      "パスワードを設定しました。",
    );
    await page.clock.fastForward(900_001);
    await second.cdp.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: second.id,
    });
    await virtualAuthenticator(page);
    const beforeAdd = await calls();
    await page.getByTestId("passkey-add").click();
    await expect(
      page.getByTestId("verification-method-password"),
    ).toBeChecked();
    await currentPassword.fill(password);
    await page.getByTestId("verification-submit").click();
    await expect(page.getByTestId("passkey-row")).toHaveCount(3);
    expect(await calls()).toEqual([...beforeAdd, "create"]);
  } finally {
    await context.close();
  }
});

test("パスキー: 同じブラウザーに別のアカウントのパスキーがあっても、自分のパスキーで本人確認できる", async ({
  browser,
}) => {
  const contexts = [await freshContext(browser), await freshContext(browser)];
  try {
    const accounts = [];
    for (const context of contexts) {
      const page = await context.newPage();
      const auth = await virtualAuthenticator(page);
      await page.clock.install();
      await registerWithPasskey(page, testUserName("reauth"));
      accounts.push({ page, auth });
    }
    const [{ page, auth }, { auth: otherAuth }] = accounts;
    const [{ credentialId: ownId }] = await credentials(auth.cdp, auth.id);
    const [other] = await credentials(otherAuth.cdp, otherAuth.id);
    // pyfltr: allow-comment — 仮想の認証器は候補が複数あると片方を自動で選ぶため、保存した順を入れ替えて両方を確かめる。
    for (const ownFirst of [true, false]) {
      const own = (await credentials(auth.cdp, auth.id)).find(
        (credential) => credential.credentialId === ownId,
      )!;
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      for (const credential of ownFirst ? [own, other] : [other, own])
        await auth.cdp.send("WebAuthn.addCredential", {
          authenticatorId: auth.id,
          credential,
        });
      await page.clock.fastForward(900_001);
      await securityOperation(page, "codes-reissue", () =>
        page.getByTestId("verification-submit").click(),
      );
      await codes(page);
    }
  } finally {
    for (const context of contexts) await context.close();
  }
});
test("パスキー: 登録・ログイン・管理・パスワード無効化と再有効化・紛失復旧・再ログイン", async ({
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const context = await browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
  const page = await context.newPage();
  await installProbe(page, { autofill: false });
  const auth = await virtualAuthenticator(page);
  const name = uniqueTestName("pk")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 32);
  try {
    await page.goto("/auth/regist_user?returnTo=%2Faccount%2Fsecurity");
    await page.locator("#user_id").fill(name);
    await page.locator("#password").fill("mismatch-password-1");
    await page.locator("#password_confirm").fill("mismatch-password-2");
    await page
      .getByRole("button", { name: "登録", exact: true })
      .press("Enter");
    await expect(page.getByRole("alert")).toContainText("一致しません");
    await page.getByTestId("passkey-user").fill(name);
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByTestId("recovery-codes")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "パスワードで登録" }),
    ).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("codes-saved")).toBeFocused();
    await whenReady(page, () => codes(page));
    await expect(page).toHaveURL(/\/account\/security/);
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 851 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.screenshot({
      path: testInfo.outputPath("security-narrow-light.png"),
      fullPage: true,
    });
    await page.getByTestId("theme-select").selectOption("dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.screenshot({
      path: testInfo.outputPath("security-narrow-dark.png"),
      fullPage: true,
    });
    await page.getByTestId("theme-select").selectOption("system");
    await page.setViewportSize({ width: 1280, height: 720 });
    await logout(page);
    // pyfltr: allow-comment — 間にタブのある「//」は別サイトのURLとして読まれるため、トップ画面へ戻す
    await page.goto("/auth/login?returnTo=%2F%09%2Fevil.example%2F");
    await whenReady(page, () => page.getByTestId("passkey-submit").click());
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await logout(page);
    await page.goto("/no-such-page");
    await expect(page).toHaveURL(/returnTo=%2Fno-such-page/);
    await page.getByTestId("passkey-submit").click();
    await expect(page).toHaveURL((url) => url.pathname === "/no-such-page");
    await whenReady(page, () => page.goto("/"));
    const account = page.getByTestId("account-menu-toggle");
    await account.focus();
    await account.press("Enter");
    await account.press("ArrowDown");
    await expect(page.getByTestId("security-link")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await expect(page.getByTestId("account-menu")).toHaveCount(0);
    await account.press("Enter");
    await account.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/account\/security/);
    await expect(page.getByTestId("passkey-name")).toHaveText("Chrome");
    await page.getByTestId("passkey-rename").click();
    await page.getByTestId("passkey-name-input").fill("破棄する名前");
    await page.getByTestId("passkey-name-cancel").click();
    await expect(page.getByTestId("passkey-name")).toHaveText("Chrome");
    await page.getByTestId("passkey-rename").click();
    await expect(page.getByTestId("passkey-name-input")).toHaveValue("Chrome");
    const nameError = page.getByText("名前を入力してください。");
    await page.getByTestId("passkey-name-input").fill("");
    await page.getByTestId("passkey-name-save").click();
    await expect(nameError).toBeVisible();
    await page.getByTestId("passkey-name-cancel").click();
    await expect(nameError).toHaveCount(0);
    await page.getByTestId("passkey-rename").click();
    await expect(nameError).toHaveCount(0);
    await page.getByTestId("passkey-name-input").fill("");
    await page.getByTestId("passkey-name-save").click();
    await expect(nameError).toBeVisible();
    await page.getByTestId("passkey-name-input").fill("端末");
    await expect(nameError).toHaveCount(0);
    const rename = waitForSuccessfulMutationResponse(page, "security.manage");
    await page.getByTestId("passkey-name-input").fill("端末のパスキー");
    await page.getByTestId("passkey-name-save").click();
    await rename;
    await expect(page.getByTestId("passkey-name")).toHaveText("端末のパスキー");
    await expect(page.getByRole("status")).toHaveText(
      "パスキーの名前を変更しました。",
    );
    await page.getByTestId("new-password").fill("old-password-123");
    await page.getByTestId("new-password-confirm").fill("old-password-123");
    await securityOperation(page, "password-set");
    const firstId = auth.id;
    await auth.cdp.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: firstId,
    });
    const second = await virtualAuthenticator(page);
    await page.getByTestId("passkey-add").click();
    await expect(page.getByTestId("passkey-row")).toHaveCount(2);
    const target = page
      .getByTestId("passkey-row")
      .filter({ hasText: "端末のパスキー" });
    await target.getByTestId("passkey-delete").click();
    await confirmDialog(page, "パスキーの削除", "キャンセル");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("passkey-row")).toHaveCount(2);
    await target.getByTestId("passkey-delete").click();
    await confirmDialog(page, "パスキーの削除", "削除");
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    await expect(page.getByRole("status")).toHaveText(
      "パスキーを削除しました。",
    );
    auth.cdp = second.cdp;
    auth.id = second.id;
    await page.getByTestId("codes-reissue").click();
    await confirmDialog(page, "復旧コードの再発行", "キャンセル");
    await expect(page.getByTestId("recovery-codes")).toHaveCount(0);
    await securityOperation(page, "codes-reissue");
    await page.getByTestId("codes-saved").check();
    await securityOperation(page, "codes-reissue");
    await expect(page.getByTestId("codes-saved")).not.toBeChecked();
    await expect(page.getByTestId("codes-continue")).toBeDisabled();
    await codes(page, true);
    await securityOperation(page, "password-disable");
    const recovery = await codes(page, true);
    await expect(page.getByTestId("current-password")).toHaveCount(0);
    const rejected = await context.request.post("/auth/login", {
      form: { user: name, password: "old-password-123" },
      maxRedirects: 0,
    });
    expect(rejected.status()).toBe(401);
    await page.getByTestId("new-password").fill("new-password-123");
    await page.getByTestId("new-password-confirm").fill("new-password-123");
    await securityOperation(page, "password-set");
    await expect(page.getByTestId("password-set")).toBeVisible();
    const stale = await browser.newContext(
      makeContextOptions({ storageState: await context.storageState() }),
    );
    const oldCredentials = await credentials(auth.cdp, auth.id);
    try {
      await logout(page);
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      await page.goto("/auth/recover?returnTo=%2Faccount%2Fsecurity");
      await page.getByTestId("passkey-user").fill(name);
      await page.getByTestId("recovery-code").fill(recovery[0]);
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByTestId("passkey-submit")).toHaveText(
        "新しいパスキーを登録",
      );
      expect(
        (
          await context.request.get("/account/security", { maxRedirects: 0 })
        ).status(),
      ).toBe(302);
      await context.clearCookies({ name: "__Host-gla-recovery" });
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByRole("alert")).toContainText(
        "復旧コードの入力に戻り",
      );
      await page.getByTestId("recovery-back").click();
      await page.getByTestId("recovery-code").fill(recovery[1]);
      await page.getByTestId("passkey-submit").click();
      await expect(
        page.getByText("本人確認が完了しました。15分以内に登録してください。"),
      ).toBeVisible();
      await expect(page.getByTestId("recovery-back")).toBeVisible();
      await page.reload();
      await page
        .getByRole("button", { name: "本人確認済みの登録を再開" })
        .click();
      await expect(page.getByTestId("recovery-back")).toBeVisible();
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByTestId("recovery-codes")).toBeVisible();
      await whenReady(page, () => codes(page));
      await expect(page).toHaveURL(/\/account\/security/);
      expect(
        (
          await stale.request.get("/account/security", { maxRedirects: 0 })
        ).status(),
      ).toBe(302);
      const nextCredentials = await credentials(auth.cdp, auth.id);
      await logout(page);
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      for (const credential of oldCredentials)
        await auth.cdp.send("WebAuthn.addCredential", {
          authenticatorId: auth.id,
          credential,
        });
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByRole("alert")).toBeVisible();
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      for (const credential of nextCredentials)
        await auth.cdp.send("WebAuthn.addCredential", {
          authenticatorId: auth.id,
          credential,
        });
      await page.getByTestId("passkey-submit").click();
      await expect(page).toHaveURL((url) => url.pathname === "/");
    } finally {
      await stale.close();
    }
  } finally {
    await context.close();
  }
});

test("パスキー: 不正originの登録失敗はユーザーIDを占有しない", async ({
  browser,
}) => {
  const context = await browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
  const page = await context.newPage();
  await virtualAuthenticator(page);
  try {
    const name = uniqueTestName("reject")
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 32);
    await page.goto("/auth/regist_user");
    await page.route("**/auth/passkey", async (route) => {
      const input = route.request().postDataJSON();
      if (input.action === "finishRegister") {
        const client = JSON.parse(
          Buffer.from(
            input.response.response.clientDataJSON,
            "base64url",
          ).toString(),
        );
        client.origin = "https://evil.example";
        input.response.response.clientDataJSON = Buffer.from(
          JSON.stringify(client),
        ).toString("base64url");
        await route.continue({ postData: JSON.stringify(input) });
      } else await route.continue();
    });
    await page.getByTestId("passkey-user").fill(name);
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("recovery-codes")).toHaveCount(0);
    await page.unroute("**/auth/passkey");
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByTestId("recovery-codes")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("パスキー: 本人確認前の再開は完了を断定せず、復旧コードの入力へ戻れる", async ({
  browser,
}) => {
  const context = await browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
  const page = await context.newPage();
  try {
    await virtualAuthenticator(page);
    await page.goto("/auth/recover");
    await page
      .getByRole("button", { name: "本人確認済みの登録を再開" })
      .click();
    await expect(page.getByText("本人確認が完了しました。")).toHaveCount(0);
    await expect(
      page.getByText("本人確認から15分以内は登録を再開できます。"),
    ).toBeVisible();
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText(
      "復旧コードの入力に戻り",
    );
    await page.getByTestId("recovery-back").click();
    await expect(page.getByTestId("recovery-code")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("パスキー: 埋め込み画面は戻り先を保って新しいタブで認証へ進む", async ({
  browser,
}) => {
  const context = await browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
  const page = await context.newPage();
  try {
    await page.goto("/auth/login");
    // Chrome拡張のポップアップ（chrome_extension/popup.html）と同じ500x500で埋め込む。
    // 既定の300x150では、リンクをスクロールで表示してもiframeの外へはみ出し、外側の文書がクリックを受ける。
    await page.setContent(
      '<iframe title="共有の認証" style="width: 500px; height: 500px; border: none" src="/auth/login?returnTo=%2Fshare%2Fingest%3Fin_popup%3D1"></iframe>',
    );
    const frame = page.frameLocator("iframe");
    await expect(frame.getByTestId("passkey-open-tab")).toBeVisible();
    await expect(frame.getByTestId("passkey-submit")).toHaveCount(0);
    const opened = context.waitForEvent("page");
    await frame.getByTestId("passkey-open-tab").click();
    const popup = await opened;
    await expect(popup).toHaveURL(
      (url) =>
        url.pathname === "/auth/login" &&
        url.searchParams.get("returnTo") === "/share/ingest?in_popup=1",
    );
    await expect(popup.getByTestId("passkey-submit")).toBeEnabled();
  } finally {
    await context.close();
  }
});

interface ProbeOptions {
  autofill?: boolean;
  deferAutofill?: boolean;
  conditionalCreate?: boolean | undefined;
  signal?: "record" | "missing" | "throw" | "pending";
  cancelCreate?: boolean;
  forgeCreateChallenge?: boolean;
}
type ProbeWindow = Window & {
  probe: {
    autofillChecks: number;
    conditionalGets: number;
    pendingGets: number;
    creates: (string | null)[];
    signals: { rpId: string; credentialId: string }[];
    failNextModalGet: boolean;
    selectCandidate: () => void;
    enableAutofill: () => void;
  };
};

async function installProbe(page: Page, options: ProbeOptions = {}) {
  await page.addInitScript((options: ProbeOptions) => {
    const pending: (() => void)[] = [];
    const autofill = Promise.withResolvers<boolean>();
    const probe: ProbeWindow["probe"] = {
      autofillChecks: 0,
      conditionalGets: 0,
      get pendingGets() {
        return pending.length;
      },
      creates: [],
      signals: [],
      failNextModalGet: false,
      enableAutofill: () => autofill.resolve(true),
      selectCandidate() {
        const select = pending.shift();
        if (!select) throw new Error("入力候補の待ち受けがない");
        select();
      },
    };
    Object.defineProperty(window, "probe", { value: probe });
    PublicKeyCredential.isConditionalMediationAvailable = async () => {
      probe.autofillChecks++;
      return options.deferAutofill
        ? autofill.promise
        : (options.autofill ?? true);
    };
    PublicKeyCredential.getClientCapabilities = async () =>
      (options.conditionalCreate === undefined
        ? {}
        : {
            conditionalCreate: options.conditionalCreate,
          }) as PublicKeyCredentialClientCapabilities;
    const signals = PublicKeyCredential as unknown as Record<string, unknown>;
    if (options.signal === "missing") delete signals.signalUnknownCredential;
    else
      signals.signalUnknownCredential = async (value: {
        rpId: string;
        credentialId: string;
      }) => {
        probe.signals.push(value);
        if (probe.signals.length === 1) {
          if (options.signal === "throw") throw new Error("非対応の提供元");
          if (options.signal === "pending")
            await Promise.withResolvers<void>().promise;
        }
      };
    const get = CredentialsContainer.prototype.get;
    CredentialsContainer.prototype.get = function (request) {
      if (request?.mediation !== "conditional") {
        if (probe.failNextModalGet) {
          probe.failNextModalGet = false;
          return Promise.reject(new DOMException("取消", "NotAllowedError"));
        }
        return get.call(this, request);
      }
      probe.conditionalGets++;
      return new Promise((resolve, reject) => {
        const select = () => {
          const { mediation: _mediation, ...modal } = request;
          get.call(this, modal).then(resolve, reject);
        };
        pending.push(select);
        request.signal?.addEventListener("abort", () => {
          pending.splice(pending.indexOf(select), 1);
          reject(request.signal?.reason);
        });
      });
    };
    const create = CredentialsContainer.prototype.create;
    CredentialsContainer.prototype.create = function (
      request?: CredentialCreationOptions & { mediation?: string },
    ) {
      probe.creates.push(request?.mediation ?? null);
      if (options.cancelCreate)
        return Promise.reject(new DOMException("取消", "NotAllowedError"));
      const { mediation: _mediation, ...modal } = request ?? {};
      if (options.forgeCreateChallenge && modal.publicKey)
        modal.publicKey = {
          ...modal.publicKey,
          challenge: crypto.getRandomValues(new Uint8Array(32)),
        };
      return create.call(this, modal);
    };
  }, options);
}
function probe<T>(page: Page, read: (value: ProbeWindow["probe"]) => T) {
  return page.evaluate(`(${read.toString()})(window.probe)`) as Promise<T>;
}
function serverCredentialId(credentialId: string) {
  return Buffer.from(credentialId, "base64").toString("base64url");
}
function testUserName(prefix: string) {
  return uniqueTestName(prefix)
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 32);
}
async function registerWithPasskey(page: Page, name: string) {
  await page.goto("/auth/regist_user?returnTo=%2Faccount%2Fsecurity");
  await page.getByTestId("passkey-user").fill(name);
  await page.getByTestId("passkey-submit").click();
  await expect(page.getByTestId("recovery-codes")).toBeVisible();
  const recovery = await whenReady(page, () => codes(page));
  await expect(page).toHaveURL(/\/account\/security/);
  return recovery;
}
async function registerWithPassword(
  page: Page,
  name: string,
  password: string,
) {
  await page.goto("/auth/regist_user");
  await page.locator('[name="user_id"]').fill(name);
  await page.locator('[name="password"]').fill(password);
  await page.locator('[name="password_confirm"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
}
async function loginWithPassword(page: Page, name: string, password: string) {
  await expect(page.getByTestId("passkey-submit")).toBeEnabled();
  await page.locator('[name="user"]').fill(name);
  await page.locator('[name="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
}
async function waitForCandidates(page: Page, conditionalGets: number) {
  await expect
    .poll(() =>
      probe(page, (value) => [value.conditionalGets, value.pendingGets]),
    )
    .toEqual([conditionalGets, 1]);
}
async function freshContext(browser: Browser) {
  return browser.newContext(
    makeContextOptions({ storageState: { cookies: [], origins: [] } }),
  );
}

test("パスキー: ユーザーID欄の入力候補から選ぶだけでログインし、失効前に待ち受けを取り直す", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page);
    await virtualAuthenticator(page);
    await page.clock.install();
    await registerWithPasskey(page, testUserName("cui"));
    await logout(page);

    await page.goto("/auth/login?returnTo=%2Faccount%2Fsecurity");
    await expect(page.locator("#user")).toHaveAttribute(
      "autocomplete",
      "username webauthn",
    );
    await waitForCandidates(page, 1);
    const refreshed = page.waitForResponse(
      (response) =>
        response.url().endsWith("/auth/passkey") &&
        response.request().postDataJSON()?.action === "beginLogin",
    );
    await page.clock.fastForward(301_000);
    await refreshed;
    await waitForCandidates(page, 2);
    await probe(page, (value) => value.selectCandidate());
    await expect(page).toHaveURL(/\/account\/security/);
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("パスキー: パスワードの失敗が続いて待つ間も、パスキーでログインできる", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext(
    makeContextOptions({
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: {
        "X-Forwarded-For": `203.0.113.${30 + testInfo.retry}`,
      },
    }),
  );
  try {
    const page = await context.newPage();
    await installProbe(page, { autofill: false });
    await virtualAuthenticator(page);
    const name = testUserName("wait");
    await registerWithPasskey(page, name);
    await logout(page);
    for (let i = 0; i < 6; i++)
      await context.request.post("/auth/login", {
        form: { user: name, password: "wrong-password" },
        headers: { Accept: "text/html" },
      });
    await loginWithPassword(page, name, "wrong-password");
    await expect(page.getByTestId("login-wait")).toBeVisible();
    await page.getByTestId("passkey-submit").click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
  } finally {
    await context.close();
  }
});

test("パスキー: 両方の画面で入力候補を待ち受けたまま、先に開いた画面からログインできる", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const first = await context.newPage();
    await installProbe(first);
    await virtualAuthenticator(first);
    await registerWithPasskey(first, testUserName("visible"));
    await logout(first);
    await waitForCandidates(first, 1);

    const second = await context.newPage();
    await installProbe(second);
    await second.goto("/auth/login");
    await waitForCandidates(second, 1);
    await waitForCandidates(first, 1);
    await probe(first, (value) => value.selectCandidate());
    await expect(first).toHaveURL((url) => url.pathname === "/");
  } finally {
    await context.close();
  }
});

test("パスキー: 非表示の別タブの開始応答が後から届いても、元のタブの入力候補からログインできる", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const first = await context.newPage();
    await installProbe(first);
    await virtualAuthenticator(first);
    await registerWithPasskey(first, testUserName("cuitabs"));
    await logout(first);
    await waitForCandidates(first, 1);

    await first.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => probe(first, (value) => value.pendingGets)).toBe(0);
    const second = await context.newPage();
    await installProbe(second);
    await second.goto("/auth/login");
    await waitForCandidates(second, 1);
    const release = Promise.withResolvers<void>();
    await second.route("**/auth/passkey", async (route) => {
      await release.promise;
      await route.continue();
    });
    const pending = second.waitForRequest("**/auth/passkey");
    await second.reload();
    await pending;
    await second.evaluate(() => {
      Object.defineProperty(document, "hidden", { get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await first.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitForCandidates(first, 2);
    const delayed = second.waitForResponse("**/auth/passkey");
    release.resolve();
    const response = await delayed;
    expect(response.ok()).toBe(true);
    await response.finished();
    await second.close();
    await probe(first, (value) => value.selectCandidate());
    await expect(first).toHaveURL((url) => url.pathname === "/");
  } finally {
    await context.close();
  }
});

test("パスキー: 待ち受け中もボタンでログインでき、ボタンの取消の後は入力候補からログインできる", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page);
    await virtualAuthenticator(page);
    await registerWithPasskey(page, testUserName("cuibtn"));
    await logout(page);

    await waitForCandidates(page, 1);
    await whenReady(page, () => page.getByTestId("passkey-submit").click());
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await logout(page);

    await waitForCandidates(page, 1);
    await probe(page, (value) => {
      value.failNextModalGet = true;
    });
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByRole("alert")).toContainText("取り消された");
    await waitForCandidates(page, 2);
    await probe(page, (value) => value.selectCandidate());
    await expect(page).toHaveURL((url) => url.pathname === "/");
  } finally {
    await context.close();
  }
});

test("パスキー: 入力候補の対応判定が遅れてもボタンでのログインを中断しない", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page, { deferAutofill: true });
    await virtualAuthenticator(page);
    await registerWithPasskey(page, testUserName("defercui"));
    await logout(page);

    let begins = 0;
    await page.route("**/auth/passkey", async (route) => {
      if (route.request().postDataJSON()?.action === "beginLogin") {
        begins++;
        if (begins === 1) await probe(page, (value) => value.enableAutofill());
      }
      await route.continue();
    });
    await page.getByTestId("passkey-submit").click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    expect(begins).toBe(1);
  } finally {
    await context.close();
  }
});

test("パスキー: 入力候補に非対応でもボタンとパスワードでログインできる", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page, { autofill: false });
    await virtualAuthenticator(page);
    const name = testUserName("nocui");
    const password = "nocui-password-123";
    await registerWithPasskey(page, name);
    await page.getByTestId("new-password").fill(password);
    await page.getByTestId("new-password-confirm").fill(password);
    await securityOperation(page, "password-set");
    await logout(page);

    await expect
      .poll(() => probe(page, (value) => value.autofillChecks))
      .toBe(1);
    expect(await probe(page, (value) => value.conditionalGets)).toBe(0);
    await page.getByTestId("passkey-submit").click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await logout(page);

    await page.goto("/auth/login?returnTo=%2Faccount%2Fsecurity");
    await expect
      .poll(() => probe(page, (value) => value.autofillChecks))
      .toBe(1);
    expect(await probe(page, (value) => value.conditionalGets)).toBe(0);
    await loginWithPassword(page, name, password);
    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test("パスキー: 埋め込み画面では入力候補の待ち受けを始めない", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page);
    await page.goto("/auth/login");
    await page.setContent(
      '<iframe title="共有の認証" style="width: 500px; height: 500px; border: none" src="/auth/login?returnTo=%2Fshare%2Fingest%3Fin_popup%3D1"></iframe>',
    );
    await expect(
      page.frameLocator("iframe").getByTestId("passkey-open-tab"),
    ).toBeVisible();
    const frame = page.frames().find((item) => item !== page.mainFrame());
    expect(
      await frame!.evaluate(
        () => (window as unknown as ProbeWindow).probe.conditionalGets,
      ),
    ).toBe(0);
  } finally {
    await context.close();
  }
});

test("パスキー: 削除したパスキーは削除後とログイン時にブラウザーへ伝え、選んだ時は削除済みと案内する", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page);
    const auth = await virtualAuthenticator(page);
    await registerWithPasskey(page, testUserName("signal"));
    const [credential] = await credentials(auth.cdp, auth.id);
    const removed = serverCredentialId(credential.credentialId);
    const rpId = new URL(page.url()).hostname;
    await page.getByTestId("new-password").fill("signal-password-123");
    await page.getByTestId("new-password-confirm").fill("signal-password-123");
    await securityOperation(page, "password-set");

    await page.getByTestId("passkey-delete").click();
    await confirmDialog(page, "パスキーの削除", "削除");
    await expect(page.getByRole("status")).toHaveText(
      "パスキーを削除しました。",
    );
    expect(await probe(page, (value) => value.signals)).toEqual([
      { rpId, credentialId: removed },
    ]);

    await logout(page);
    await page.getByTestId("passkey-submit").click();
    await expect(page.getByRole("alert")).toContainText("削除済み");
    expect(await probe(page, (value) => value.signals)).toEqual([
      { rpId, credentialId: removed },
    ]);

    await waitForCandidates(page, 2);
    await probe(page, (value) => value.selectCandidate());
    await expect
      .poll(() => probe(page, (value) => value.signals.length))
      .toBe(2);
    await expect(page.getByRole("alert")).toContainText("削除済み");
    await expect(page).toHaveURL(/\/auth\/login/);
  } finally {
    await context.close();
  }
});

const signalStates = {
  record: "実行できる",
  missing: "無い",
  throw: "例外を投げる",
  pending: "処理中のまま",
} as const;

async function beginRecovery(page: Page, name: string, code: string) {
  await page.goto("/auth/recover?returnTo=%2Faccount%2Fsecurity");
  await page.getByTestId("passkey-user").fill(name);
  await page.getByTestId("recovery-code").fill(code);
  await page.getByTestId("passkey-submit").click();
  await expect(page.getByTestId("passkey-submit")).toHaveText(
    "新しいパスキーを登録",
  );
}

for (const signal of ["record", "missing", "throw", "pending"] as const)
  test(`パスキー: 復旧は初回のSignal APIが${signalStates[signal]}環境でも完了し、旧パスキーだけを通知対象にする`, async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    try {
      const page = await context.newPage();
      await installProbe(page, { signal });
      let auth = await virtualAuthenticator(page);
      const name = testUserName("recsig");
      const recovery = await registerWithPasskey(page, name);
      const [first] = await credentials(auth.cdp, auth.id);
      const oldIds = [serverCredentialId(first.credentialId)];
      if (signal === "throw" || signal === "pending") {
        await auth.cdp.send("WebAuthn.removeVirtualAuthenticator", {
          authenticatorId: auth.id,
        });
        auth = await virtualAuthenticator(page);
        await page.getByTestId("passkey-add").click();
        await expect(page.getByTestId("passkey-row")).toHaveCount(2);
        const [second] = await credentials(auth.cdp, auth.id);
        oldIds.push(serverCredentialId(second.credentialId));
      }
      await logout(page);
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      await beginRecovery(page, name, recovery[0]);
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByTestId("recovery-codes")).toBeVisible();
      const rpId = new URL(page.url()).hostname;
      await expect
        .poll(() =>
          probe(page, (value) =>
            value.signals
              .map(({ rpId, credentialId }) => `${rpId}/${credentialId}`)
              .sort(),
          ),
        )
        .toEqual(
          signal === "missing"
            ? []
            : oldIds.map((credentialId) => `${rpId}/${credentialId}`).sort(),
        );
      const [next] = await credentials(auth.cdp, auth.id);
      expect(oldIds).not.toContain(serverCredentialId(next.credentialId));
      const nextCodes = await codes(page);
      expect(nextCodes[0]).not.toBe(recovery[0]);
      await expect(page).toHaveURL(/\/account\/security$/);
      await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    } finally {
      await context.close();
    }
  });

for (const failure of ["サーバーエラー", "応答なし"] as const)
  test(`パスキー: 復旧完了の${failure}はエラーを表示し、旧パスキーを通知しない`, async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    try {
      const page = await context.newPage();
      await installProbe(page);
      const auth = await virtualAuthenticator(page);
      const name = testUserName("lostrec");
      const recovery = await registerWithPasskey(page, name);
      await logout(page);
      await auth.cdp.send("WebAuthn.clearCredentials", {
        authenticatorId: auth.id,
      });
      await beginRecovery(page, name, recovery[0]);
      await page.route("**/auth/passkey", async (route) => {
        if (route.request().postDataJSON()?.action !== "finishRecovery")
          return route.continue();
        if (failure === "応答なし") return route.abort("connectionreset");
        return route.fulfill({ status: 503, json: {} });
      });
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByRole("alert")).toContainText(
        failure === "応答なし"
          ? "サーバーへ接続できませんでした。"
          : "認証に失敗しました。",
      );
      await expect(page.getByTestId("passkey-submit")).toBeEnabled();
      await expect(page.getByTestId("recovery-codes")).toHaveCount(0);
      await expect(page).toHaveURL(/\/auth\/recover\?/);
      expect(await probe(page, (value) => value.signals)).toEqual([]);
    } finally {
      await context.close();
    }
  });

for (const signal of ["missing", "throw", "pending"] as const)
  test(`パスキー: Signal APIが${signalStates[signal]}環境でも、削除と削除済みの案内は従来どおり`, async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    try {
      const page = await context.newPage();
      await installProbe(page, { signal });
      await virtualAuthenticator(page);
      await registerWithPasskey(page, testUserName("nosig"));
      await page.getByTestId("new-password").fill("nosig-password-123");
      await page.getByTestId("new-password-confirm").fill("nosig-password-123");
      await securityOperation(page, "password-set");
      await page.getByTestId("passkey-delete").click();
      await confirmDialog(page, "パスキーの削除", "削除");
      await expect(page.getByRole("status")).toHaveText(
        "パスキーを削除しました。",
      );
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByTestId("passkey-row")).toHaveCount(0);
      await logout(page);
      await page.getByTestId("passkey-submit").click();
      await expect(page.getByRole("alert")).toContainText("削除済み");
    } finally {
      await context.close();
    }
  });

test("パスキー: 削除の応答を受け取れなかった時はブラウザーへ伝えない", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page);
    await virtualAuthenticator(page);
    await registerWithPasskey(page, testUserName("lostdel"));
    await page.getByTestId("new-password").fill("lostdel-password-123");
    await page.getByTestId("new-password-confirm").fill("lostdel-password-123");
    await securityOperation(page, "password-set");
    await page.route("**/api/trpc/security.manage**", (route) =>
      route.abort("connectionreset"),
    );
    await page.getByTestId("passkey-delete").click();
    await confirmDialog(page, "パスキーの削除", "削除");
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await probe(page, (value) => value.signals)).toEqual([]);
  } finally {
    await context.close();
  }
});

test("パスキー: パスワードでログインした最初の画面で一度だけ自動作成し、以降の画面遷移では試さない", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page, { conditionalCreate: true });
    await virtualAuthenticator(page);
    const name = testUserName("auto");
    const password = "auto-password-123";
    await registerWithPassword(page, name, password);
    expect(await probe(page, (value) => value.creates)).toEqual([]);
    await logout(page);
    const finished = waitForSuccessfulMutationResponse(page, "security.manage");
    await loginWithPassword(page, name, password);
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await finished;
    expect(await probe(page, (value) => value.creates)).toEqual([
      "conditional",
    ]);
    expect(await probe(page, (value) => value.signals)).toEqual([]);
    await page.goto("/account/security");
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    await page.reload();
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    expect(await probe(page, (value) => value.creates)).toEqual([]);
    await expect(page.getByRole("alert")).toHaveCount(0);

    await logout(page);
    await page.getByTestId("passkey-submit").click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
    expect(await probe(page, (value) => value.creates)).toEqual([]);
  } finally {
    await context.close();
  }
});

test("パスキー: 通常タブの共有画面に戻るときも一度だけ自動作成する", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page, { conditionalCreate: true });
    await virtualAuthenticator(page);
    const name = testUserName("autoshare");
    const password = "autoshare-password-123";
    await registerWithPassword(page, name, password);
    await logout(page);

    const sharedText = "共有するテスト用テキスト";
    const target = "/share/ingest?" + new URLSearchParams({ text: sharedText });
    await page.goto("/auth/login?" + new URLSearchParams({ returnTo: target }));
    const finished = waitForSuccessfulMutationResponse(page, "security.manage");
    await loginWithPassword(page, name, password);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/share/ingest" &&
        url.searchParams.get("text") === sharedText,
    );
    await expect(page.getByRole("textbox", { name: "内容" })).toHaveValue(
      sharedText,
    );
    await finished;
    expect(await probe(page, (value) => value.creates)).toEqual([
      "conditional",
    ]);
    await page.goto("/account/security");
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
    expect(await probe(page, (value) => value.creates)).toEqual([]);
  } finally {
    await context.close();
  }
});

for (const conditionalCreate of [undefined, false])
  test(`パスキー: 条件付き作成が${conditionalCreate === undefined ? "無い" : "false の"}環境では自動作成を試さない`, async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    try {
      const page = await context.newPage();
      await installProbe(page, { conditionalCreate });
      await virtualAuthenticator(page);
      const name = testUserName("noauto");
      await registerWithPassword(page, name, "noauto-password-123");
      await logout(page);
      await loginWithPassword(page, name, "noauto-password-123");
      await expect(page).toHaveURL((url) => url.pathname === "/");
      await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
      expect(await probe(page, (value) => value.creates)).toEqual([]);
    } finally {
      await context.close();
    }
  });

test("パスキー: 埋め込み画面からのログインでは自動作成せず、通常タブにも持ち越さない", async ({
  browser,
}) => {
  const context = await freshContext(browser);
  try {
    const page = await context.newPage();
    await installProbe(page, { conditionalCreate: true });
    await virtualAuthenticator(page);
    const name = testUserName("autoembed");
    const password = "autoembed-password-123";
    await registerWithPassword(page, name, password);
    await logout(page);
    await page.setContent(
      '<iframe title="共有の認証" style="width: 500px; height: 500px; border: none" src="/auth/login?returnTo=%2Fshare%2Fingest%3Fin_popup%3D1"></iframe>',
    );
    const frame = page.frameLocator("iframe");
    await frame.locator('[name="user"]').fill(name);
    await frame.locator('[name="password"]').fill(password);
    const landed = page.waitForResponse((response) =>
      response.url().includes("/share/ingest"),
    );
    await frame.locator('form button[type="submit"]').click();
    await landed;
    const inner = page.frames().find((item) => item !== page.mainFrame());
    await expect
      .poll(() => inner!.evaluate(() => location.pathname + location.search))
      .toBe("/share/ingest?in_popup=1");
    expect(
      await inner!.evaluate(
        () => (window as unknown as ProbeWindow).probe.creates,
      ),
    ).toEqual([]);
    expect(
      (await context.cookies()).some(
        (cookie) => cookie.name === "__Host-gla-auto-passkey",
      ),
    ).toBe(false);
    const normalTab = await context.newPage();
    await installProbe(normalTab, { conditionalCreate: true });
    await virtualAuthenticator(normalTab);
    await normalTab.goto("/account/security");
    await expect(normalTab).toHaveURL(/\/account\/security$/);
    await expect(normalTab.getByTestId("passkey-add")).toBeEnabled();
    await expect(normalTab.getByTestId("passkey-row")).toHaveCount(0);
    expect(await probe(normalTab, (value) => value.creates)).toEqual([]);
  } finally {
    await context.close();
  }
});

for (const failure of [
  "cancel",
  "rejected",
  "lostRequest",
  "lostResponse",
] as const)
  test(`パスキー: 自動作成の${{ cancel: "取消", rejected: "サーバーの拒否", lostRequest: "完了要求の欠落", lostResponse: "保存後の完了応答の欠落" }[failure]}は表示せず、拒否の時だけブラウザーへ伝える`, async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    try {
      const page = await context.newPage();
      await installProbe(page, {
        conditionalCreate: true,
        cancelCreate: failure === "cancel",
        forgeCreateChallenge: failure === "rejected",
      });
      const auth = await virtualAuthenticator(page);
      const name = testUserName(`autofail${failure}`);
      const password = "autofail-password-123";
      await registerWithPassword(page, name, password);
      await logout(page);
      let manageRequests = 0;
      let finishWasSuccessful = false;
      await page.route("**/api/trpc/security.manage**", async (route) => {
        manageRequests++;
        if (manageRequests === 2) {
          if (failure === "lostRequest") return route.abort("connectionreset");
          if (failure === "lostResponse") {
            const response = await route.fetch();
            finishWasSuccessful = response.ok();
            return route.abort("connectionreset");
          }
        }
        return route.continue();
      });
      const warning = page.waitForEvent(
        "console",
        (message) =>
          message.type() === "warning" &&
          message
            .text()
            .startsWith(
              failure === "cancel"
                ? "パスキーは自動で作成されませんでした。"
                : "自動で作成したパスキーを保存できませんでした。",
            ),
      );
      await loginWithPassword(page, name, password);
      await expect(page).toHaveURL((url) => url.pathname === "/");
      await warning;
      expect(await probe(page, (value) => value.creates)).toEqual([
        "conditional",
      ]);
      if (failure === "rejected") {
        const [created] = await credentials(auth.cdp, auth.id);
        expect(await probe(page, (value) => value.signals)).toEqual([
          {
            rpId: new URL(page.url()).hostname,
            credentialId: serverCredentialId(created.credentialId),
          },
        ]);
      } else {
        expect(await probe(page, (value) => value.signals)).toEqual([]);
      }
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByTestId("account-menu-toggle")).toBeEnabled();
      await page.unroute("**/api/trpc/security.manage**");
      await page.goto("/account/security");
      if (failure === "lostResponse") {
        expect(finishWasSuccessful).toBe(true);
        await expect(page.getByTestId("passkey-row")).toHaveCount(1);
        await page.reload();
        await expect(page.getByTestId("passkey-row")).toHaveCount(1);
        await logout(page);
        await page.getByTestId("passkey-submit").click();
        await expect(page).toHaveURL((url) => url.pathname === "/");
      } else {
        await expect(page.getByTestId("passkey-row")).toHaveCount(0);
      }
    } finally {
      await context.close();
    }
  });
