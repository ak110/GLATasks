import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { QueryClient } from "@tanstack/svelte-query";
import { afterEach, expect, it, vi } from "vitest";
import { queryKeys } from "#lib/client/query-options.ts";
import { isUserBusy, saveRecoveryDrafts } from "#lib/client/ui/user-busy.ts";
import SecurityFixture from "./SecurityPage.test-fixture.svelte";

const mocks = vi.hoisted(() => ({
  list: vi.fn<() => Promise<RouterOutputs["security"]["list"]>>(),
  manage:
    vi.fn<
      (
        input: RouterInputs["security"]["manage"],
      ) => Promise<RouterOutputs["security"]["manage"]>
    >(),
  register: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", async (load) => ({
  ...(await load<typeof import("@simplewebauthn/browser")>()),
  browserSupportsWebAuthn: () => true,
  startRegistration: mocks.register,
}));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: {
    security: {
      list: { query: mocks.list },
      manage: { mutate: mocks.manage },
    },
  },
}));
vi.mock("$app/navigation", () => ({
  invalidateAll: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("#lib/components/layout/Header.svelte", () => ({
  default: () => ({}),
}));
vi.mock("#lib/client/query-sync.ts", () => ({
  subscribeQueryEvents: vi.fn(),
}));

const key = {
  id: "key-1",
  name: "端末",
  created: "2026-01-01T00:00:00.000Z",
  lastUsed: null,
} satisfies RouterOutputs["security"]["list"]["passkeys"][number];
let client: QueryClient;
async function open(
  passkeys: (typeof key)[],
  authenticatedUntil: number,
  passwordEnabled = true,
) {
  mocks.list.mockResolvedValue({
    passkeys,
    authenticatedUntil,
    passwordEnabled,
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(SecurityFixture, {
    client,
    data: {
      authenticatedUntil,
      passwordEnabled,
      passkeys,
      passkeysLoadedAt: new Date().toISOString(),
      recovery_user_id: 1,
    },
  });
  await waitFor(() =>
    expect(client.getQueriesData({ queryKey: queryKeys.passkeys })).toEqual([
      [expect.anything(), passkeys],
    ]),
  );
}
async function changeInAnotherTab(passkeys: (typeof key)[]) {
  mocks.list.mockResolvedValue({
    passkeys,
    authenticatedUntil: 0,
    passwordEnabled: true,
  });
  await client.refetchQueries({ queryKey: queryKeys.passkeys });
}
afterEach(() => {
  client.clear();
  vi.resetAllMocks();
});

it("別タブでのパスキーの追加と削除を、無効化のボタンと本人確認の選択肢へ反映する", async () => {
  await open([], 0);
  const disable = screen.getByTestId("password-disable");
  expect(disable).toBeDisabled();

  await changeInAnotherTab([key]);
  await waitFor(() => expect(disable).toBeEnabled());
  expect(
    screen.queryByText("先にパスキーを追加してください。"),
  ).not.toBeInTheDocument();
  await fireEvent.click(disable);
  const dialog = await screen.findByRole("dialog", { name: "本人確認" });
  await fireEvent.click(
    within(dialog).getByTestId("verification-method-passkey"),
  );
  expect(
    within(dialog).queryByTestId("current-password"),
  ).not.toBeInTheDocument();

  await changeInAnotherTab([]);
  await waitFor(() =>
    expect(
      within(dialog).queryByTestId("verification-method-passkey"),
    ).not.toBeInTheDocument(),
  );
  const password = within(dialog).getByTestId("current-password");
  expect(password).toBeVisible();
  await waitFor(() => expect(password).toHaveFocus());
  await fireEvent.click(
    within(dialog).getByRole("button", { name: "キャンセル" }),
  );
  await waitFor(() =>
    expect(
      screen.getByText("先にパスキーを追加してください。"),
    ).toBeInTheDocument(),
  );
  expect(disable).toBeDisabled();
});

it("パスキーの追加で通信と認証器の応答を待つ間は再読み込みを保留し、取り消し後に解除する", async () => {
  await open([], Date.now() + 60_000);
  const begin = Promise.withResolvers<RouterOutputs["security"]["manage"]>();
  const registration = Promise.withResolvers<never>();
  mocks.manage.mockReturnValueOnce(begin.promise);
  mocks.register.mockReturnValueOnce(registration.promise);

  await fireEvent.click(screen.getByTestId("passkey-add"));
  expect(isUserBusy()).toBe(true);
  begin.resolve({
    options: {
      rp: { name: "GLATasks" },
      extensions: { credProps: true },
      user: { id: "AQ", name: "test", displayName: "test" },
      challenge: "AQID",
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    },
  });
  await waitFor(() => expect(mocks.register).toHaveBeenCalledOnce());
  expect(isUserBusy()).toBe(true);
  registration.reject(new DOMException("", "NotAllowedError"));
  await screen.findByRole("alert");
  expect(isUserBusy()).toBe(false);
});

it("復旧コードの「続ける」を連打しても、無効化を1回だけ確定する", async () => {
  await open([key], Date.now() + 60_000);
  const confirmed =
    Promise.withResolvers<RouterOutputs["security"]["manage"]>();
  mocks.manage.mockImplementation(({ action }) =>
    action === "prepareDisable"
      ? Promise.resolve<RouterOutputs["security"]["manage"]>({
          codes: ["a".repeat(32)],
          attemptId: "attempt",
        })
      : confirmed.promise,
  );
  await fireEvent.click(screen.getByTestId("password-disable"));
  const next = await screen.findByTestId("codes-continue");
  await waitFor(() => expect(next).not.toHaveAttribute("aria-disabled"));
  expect(isUserBusy()).toBe(true);
  expect(saveRecoveryDrafts()).toBe(false);
  await fireEvent.click(screen.getByTestId("codes-saved"));
  expect(isUserBusy()).toBe(true);
  await fireEvent.click(next);
  await fireEvent.click(next);
  expect(next).toHaveAttribute("aria-disabled", "true");
  confirmed.resolve({ success: true });
  await screen.findByText(
    "パスワードを無効化しました。パスキーでログインしてください。",
  );
  expect(
    mocks.manage.mock.calls.filter(
      ([input]) => input.action === "confirmDisable",
    ),
  ).toHaveLength(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(isUserBusy()).toBe(false);
  expect(saveRecoveryDrafts()).toBe(true);
});

it("別のパスキーが消えて削除できなくなる時は追加へフォーカスを移す", async () => {
  await open([key, { ...key, id: "key-2" }], 0, false);
  const remove = screen.getAllByTestId("passkey-delete")[0];
  remove.focus();
  expect(remove).toHaveFocus();
  await changeInAnotherTab([key]);
  await waitFor(() => expect(remove).toBeDisabled());
  expect(screen.getByTestId("passkey-add")).toHaveFocus();
});
