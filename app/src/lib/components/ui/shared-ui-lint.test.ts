import path from "node:path";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../../../..");
const eslint = new ESLint({ cwd: root });

async function lint(
  markup: string,
  script = "",
  { rule = "shared-ui", file = "routes/sample/+page.svelte" } = {},
) {
  const [result] = await eslint.lintText(
    `<script lang="ts">\n${script}\n</script>\n\n${markup}\n`,
    { filePath: path.join(root, "app/src", file) },
  );
  return result.messages
    .filter(({ ruleId }) => ruleId === `glatasks/${rule}`)
    .map(({ message }) => message);
}

describe("glatasks/shared-ui", () => {
  // pyfltr: allow-comment — 初回の実行だけに含まれるESLintの設定とプラグインの読み込みを、判定の制限時間から分ける。
  beforeAll(() => lint(""), 60_000);

  it.each([
    [
      "色付きのボタン",
      '<button class="rounded-control bg-primary">追加</button>',
      "Button.svelte",
    ],
    [
      "条件で色を付けたボタン",
      "<button class=\"p-1 {true ? 'bg-danger-fill' : ''}\">削除</button>",
      "Button.svelte",
    ],
    [
      "class指令で色を付けたボタン",
      "<button class:bg-danger-fill={true}>削除</button>",
      "Button.svelte",
    ],
    [
      "ボタンに見せたリンク",
      '<a href="/" class="bg-primary">開く</a>',
      "buttonClass()",
    ],
    [
      "枠を付けた入力欄",
      '<input class="w-full rounded-control border" />',
      "inputClass",
    ],
    [
      "文字を指定したラベル",
      '<label class="font-medium">名前<input /></label>',
      "fieldLabelClass",
    ],
    ["画面の題名", "<h1>題名</h1>", "PageBody.svelte"],
    [
      "文字を指定した見出し",
      '<h2 class="text-xl">見出し</h2>',
      "sectionTitleClass",
    ],
    [
      "直接書いた枠",
      '<div class="rounded-block border bg-surface">中身</div>',
      "cardClass",
    ],
    [
      "直接書いた本文の幅",
      '<div class="mx-auto max-w-4xl">中身</div>',
      "PageBody.svelte",
    ],
    [
      "直接書いた取得の失敗",
      '<div role="alert" data-query-error-key="k">失敗</div>',
      "QueryError.svelte",
    ],
    [
      "見た目を足した共通のボタン",
      '<Button class="bg-success">追加</Button>',
      "役割で選ぶ",
    ],
  ])("%sを見つけ、使う部品を示す", async (_, markup, component) => {
    expect(await lint(markup)).toEqual([expect.stringContaining(component)]);
  });

  it("同じファイルの定数に置いた色も見つける", async () => {
    expect(
      await lint(
        "<button class={look}>追加</button>",
        'const look = "rounded-control bg-primary";',
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["一覧の行", '<button class="flex w-full px-4 hover:bg-hover">行</button>'],
    [
      "置く場所だけを指定した共通のボタン",
      '<Button class="mt-2 w-full">追加</Button>',
    ],
    ["共通の定義を使う入力欄", '<input class="w-20 {inputClass}" />'],
  ])("%sは通す", async (_, markup) => {
    expect(await lint(markup)).toEqual([]);
  });
});

describe("glatasks/irreversible-action", () => {
  beforeAll(() => lint(""), 60_000);

  const lintAction = (markup: string, script = "", file?: string) =>
    lint(markup, script, { rule: "irreversible-action", file });

  it.each([
    [
      "補助のボタン",
      '<Button variant="secondary">パスキーを削除</Button>',
      'variant="danger"',
    ],
    [
      "条件で補助になるボタン",
      "<Button variant={busy ? 'secondary' : 'danger'}>破棄</Button>",
      'variant="danger"',
    ],
    [
      "名前を条件で変えるボタン",
      '<Button variant="primary">{#if busy}処理中{:else}上書き{/if}</Button>',
      'variant="danger"',
    ],
    [
      "役割を省いた確認ダイアログ",
      '<ConfirmDialog title="確認" confirmLabel="削除" />',
      'variant="danger"',
    ],
    [
      "役割を省いたアイコンのボタン",
      "<IconButton aria-label={`${name}を削除`} />",
      'tone="danger"',
    ],
    [
      "普通のメニューの項目",
      "<button class={menuItemClass}>他のリストに統合</button>",
      "menuDangerItemClass",
    ],
    [
      "ボタンの見た目のリンク",
      "<a href=\"/\" class={buttonClass('secondary')}>破棄: {name}</a>",
      'buttonClass("danger")',
    ],
  ])("%sを見つけ、使う部品を示す", async (_, markup, component) => {
    expect(await lintAction(markup)).toEqual([
      expect.stringContaining(component),
    ]);
  });

  it("共通の部品の中も調べる", async () => {
    expect(
      await lintAction(
        '<Button variant="secondary">破棄</Button>',
        "",
        "lib/components/ui/Sample.svelte",
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["危険な操作のボタン", '<Button variant="danger">削除</Button>'],
    [
      "色の付いた面の上のアイコン",
      '<IconButton tone="inherit" aria-label="破棄" />',
    ],
    [
      "危険な操作のメニューの項目",
      "<button class={menuDangerItemClass}>削除</button>",
    ],
    [
      "元に戻せる操作",
      '<Button variant="secondary">削除した記録を表示</Button>',
    ],
  ])("%sは通す", async (_, markup) => {
    expect(await lintAction(markup)).toEqual([]);
  });
});

describe("glatasks/busy-button", () => {
  beforeAll(() => lint(""), 60_000);
  const check = (markup: string) =>
    lint(markup, "", {
      rule: "busy-button",
      file: "lib/components/ui/Sample.svelte",
    });
  it.each([
    "busy || !editingAvailable",
    "busy || (usePassword && !password)",
    "processing || !current || query.isFetching",
    "isFetching",
    "submitting !== undefined",
    "!selectedTargetId || submitting",
    "!!saving",
    "pending",
    "deletion.pending",
    "draft.sending",
    "mutation.isPending",
    "createState.kind === 'sending'",
    'deleteState.kind === "sending"',
    "exportState.kind === 'sending'",
    "isSaving",
    "savingDefaults",
    "requestBusy",
    "adding",
    "loadingPeriod",
    "isFetchingNextPage",
  ])("処理中の式 %s を見つける", async (expression) => {
    expect(
      await check(`<ConfirmDialog confirmDisabled={${expression}} />`),
    ).toEqual([expect.stringContaining("busy")]);
    for (const component of ["Button", "IconButton", "CancelButton"]) {
      expect(await check(`<${component} disabled={${expression}} />`)).toEqual([
        expect.stringContaining("busy"),
      ]);
    }
  });
  it.each([
    "<ConfirmDialog confirmDisabled={deletion.confirmDisabled} />",
    "<Button disabled={!ready} />",
    "<Button disabled={!input.trim()} />",
    "<Button disabled={!editingAvailable} {busy} />",
    "<input disabled={busy} />",
    "<Button disabled={name === 'busy day'} />",
    "<Button disabled={name === 'pending'} />",
    "<Button disabled={!pendingItems.length} />",
  ])("%sを通す", async (markup) => {
    expect(await check(markup)).toEqual([]);
  });
});
