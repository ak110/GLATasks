/**
 * @fileoverview 取り消せない操作なのに、普通の操作用のコンポーネントを使った箇所を見つけるESLintルール（pyfltr: allow-comment）
 *
 * 画面に出る操作名の終わりの動詞で判定する。動詞の一覧にない操作は見つけない。
 */
import { createStringReader } from "./shared-ui.js";

const IRREVERSIBLE =
  /(?:削除|消去|破棄|上書き|無効化|失効|再発行|統合)(?:する)?(?:\s*[:：(（].*)?$/;

const ROLES = {
  Button: {
    prop: "variant",
    allowed: ["danger"],
    message: '`variant="danger"`を使う。',
  },
  ConfirmDialog: {
    prop: "variant",
    allowed: ["danger"],
    message: '`variant="danger"`を使う。',
  },
  IconButton: {
    prop: "tone",
    allowed: ["danger", "dangerActive", "inherit"],
    message: '`tone="danger"`、色の付いた面の上なら`tone="inherit"`を使う。',
  },
};

/** pyfltr: allow-comment @type {import("eslint").Rule.RuleModule} */
export default {
  meta: { type: "problem", schema: [], messages: { role: "{{message}}" } },
  create(context) {
    const { sourceCode } = context;
    const strings = createStringReader(sourceCode);

    function childTexts(node) {
      if (node.type === "SvelteText") return [node.value];
      if (node.type === "SvelteMustacheTag") return strings(node.expression);
      return [...(node.children ?? []), node.else]
        .filter(Boolean)
        .flatMap(childTexts);
    }

    return {
      SvelteElement(node) {
        const name = node.name.name;
        if (typeof name !== "string") return;
        const attribute = (key) =>
          node.startTag.attributes.find(
            (item) => item.type === "SvelteAttribute" && item.key.name === key,
          );
        const values = (key) =>
          (attribute(key)?.value ?? []).flatMap((part) => strings(part));

        const role = ROLES[name];
        const classText = attribute("class")
          ? sourceCode.getText(attribute("class"))
          : "";
        let message;
        if (role) {
          const chosen = values(role.prop);
          if (
            attribute(role.prop)
              ? chosen.some((value) => !role.allowed.includes(value))
              : !node.startTag.attributes.some(
                  (item) =>
                    item.type === "SvelteShorthandAttribute" &&
                    item.key.name === role.prop,
                )
          )
            message = role.message;
        } else if (/\bmenuItemClass\b/.test(classText)) {
          message = "メニューの項目は`menuDangerItemClass`を使う。";
        } else if (/\bbuttonClass\(\s*["'](?!danger["'])/.test(classText)) {
          message = '`buttonClass("danger")`を使う。';
        }
        if (!message) return;

        const label = [
          ...node.children.flatMap(childTexts),
          ...["aria-label", "title", "confirmLabel"].flatMap(values),
        ]
          .map((text) => text.trim())
          .find((text) => IRREVERSIBLE.test(text));
        if (label)
          context.report({
            node: node.startTag,
            messageId: "role",
            data: {
              message: `「${label}」は取り消せない操作なので、${message}役割とコンポーネントの対応は.claude/skills/sveltekit/references/style.md「ボタン」にある。`,
            },
          });
      },
    };
  },
};
