/**
 * @fileoverview 共通のコンポーネントや定義を使わず、画面に見た目を直接書いた箇所を見つけるESLintルール（pyfltr: allow-comment）
 *
 * コンポーネントと定義の一覧は`.claude/skills/sveltekit/references/style.md`にある。
 * 直接書いたクラスと、同じファイルの定数に置いたクラスを調べる。インポートした値の中身は調べない。
 */

const GUIDE =
  "一覧は.claude/skills/sveltekit/references/style.md「共通のコンポーネントと定義」にある。";

const SOLID_BACKGROUND = /^bg-(?!transparent$|none$|inherit$|current$)/;
const TEXT_STYLE = /^(?:font-|text-(?:xs|sm|base|lg|xl|\dxl|\[))/;
const FIELD_STYLE = /^(?:border|rounded|bg-)/;
const COMPONENT_LOOK =
  /^(?:bg-|border|rounded|font-|shadow|p[xytrbl]?-|text-(?!left$|center$|right$))/;

const TITLE =
  "見出しは`pageTitleClass`・`sectionTitleClass`・`subsectionTitleClass`を使う。";
const CHECKS = {
  button: {
    test: SOLID_BACKGROUND,
    message:
      "色付きのボタンは`Button.svelte`（役割は`variant`）、アイコンだけなら`IconButton.svelte`、選択の切り替えは`ToggleButton.svelte`を使う。",
  },
  a: {
    test: SOLID_BACKGROUND,
    message: "ボタンの見た目のリンクは`button.ts`の`buttonClass()`を使う。",
  },
  label: {
    test: (token) => SOLID_BACKGROUND.test(token) || TEXT_STYLE.test(token),
    message:
      "ラベルは`fieldLabelClass`・`labelTextClass`・`choiceLabelClass`、ファイルを選ぶボタンなら`button.ts`の`filePickerClass`を使う。",
  },
  h2: { test: TEXT_STYLE, message: TITLE },
  h3: { test: TEXT_STYLE, message: TITLE },
  input: { test: FIELD_STYLE, message: "入力欄は`inputClass`を使う。" },
  select: { test: FIELD_STYLE, message: "選択欄は`inputClass`を使う。" },
  textarea: { test: FIELD_STYLE, message: "入力欄は`inputClass`を使う。" },
  table: { test: TEXT_STYLE, message: "表は`tableClass`を使う。" },
};
const SHARED_COMPONENTS = new Set(["Button", "IconButton"]);

function unconditionalTokens(text) {
  return text.split(/\s+/).flatMap((token) => {
    const parts = token.split(":");
    const variants = parts.slice(0, -1);
    return variants.every((name) => /^(?:dark|sm|md|lg|xl|2xl)$/.test(name))
      ? [parts.at(-1)]
      : [];
  });
}

export function createStringReader(sourceCode) {
  function strings(node, seen = new Set()) {
    if (!node || typeof node !== "object" || seen.has(node)) return [];
    seen.add(node);
    if (node.type === "SvelteLiteral") return [node.value];
    if (node.type === "Literal")
      return typeof node.value === "string" ? [node.value] : [];
    if (node.type === "TemplateElement") return [node.value.cooked ?? ""];
    if (node.type === "ConditionalExpression")
      return [node.consequent, node.alternate].flatMap((part) =>
        strings(part, seen),
      );
    if (node.type === "BinaryExpression" && node.operator !== "+") return [];
    if (node.type === "Identifier") {
      for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable)
          return variable.defs.flatMap((def) =>
            def.type === "Variable" ? strings(def.node.init, seen) : [],
          );
      }
      return [];
    }
    return (sourceCode.visitorKeys[node.type] ?? []).flatMap((key) =>
      [node[key]].flat().flatMap((child) => strings(child, seen)),
    );
  }
  return strings;
}

/** pyfltr: allow-comment @type {import("eslint").Rule.RuleModule} */
export default {
  meta: { type: "problem", schema: [], messages: { shared: "{{message}}" } },
  create(context) {
    const { sourceCode } = context;

    const strings = createStringReader(sourceCode);

    function classTokens(attributes) {
      return attributes.flatMap((attribute) => {
        if (
          attribute.type === "SvelteAttribute" &&
          attribute.key.name === "class"
        )
          return unconditionalTokens(
            attribute.value.flatMap((part) => strings(part)).join(" "),
          );
        if (attribute.type === "SvelteDirective" && attribute.kind === "Class")
          return unconditionalTokens(
            sourceCode.getText(attribute.key).replace(/^class:/, ""),
          );
        return [];
      });
    }

    return {
      SvelteElement(node) {
        const name = node.name.name;
        if (typeof name !== "string") return;
        const { attributes } = node.startTag;
        const tokens = classTokens(attributes);
        const report = (message) =>
          context.report({
            node: node.startTag,
            messageId: "shared",
            data: { message: `${message}${GUIDE}` },
          });

        if (SHARED_COMPONENTS.has(name)) {
          if (tokens.some((token) => COMPONENT_LOOK.test(token)))
            report(
              `\`${name}\`の\`class\`は、余白や幅など置く場所の指定だけに使う。見た目は役割で選ぶ。`,
            );
          return;
        }
        if (name === "h1") {
          report(
            "画面の題名は`PageBody.svelte`か`CardPage.svelte`の`title`に渡す。",
          );
          return;
        }
        const check = CHECKS[name];
        if (
          check &&
          tokens.some((token) =>
            typeof check.test === "function"
              ? check.test(token)
              : check.test.test(token),
          )
        ) {
          report(check.message);
          return;
        }
        const has = (token) => tokens.includes(token);
        if (
          has("border") &&
          has("bg-surface") &&
          tokens.some((token) => /^rounded(?:-|$)/.test(token))
        )
          report("枠は`cardClass`を使う。");
        else if (
          has("mx-auto") &&
          tokens.some((token) => /^max-w-(?:\d?xl|\d+|\[)/.test(token))
        )
          report("画面の本文の幅と余白は`PageBody.svelte`に任せる。");
        else if (
          attributes.some(
            (attribute) =>
              attribute.type === "SvelteAttribute" &&
              attribute.key.name === "data-query-error-key",
          ) &&
          attributes.some(
            (attribute) =>
              attribute.type === "SvelteAttribute" &&
              attribute.key.name === "role",
          )
        )
          report("取得の失敗と再試行は`QueryError.svelte`で表示する。");
      },
    };
  },
};
