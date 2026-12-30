const processing =
  /^(?:is)?(?:adding|busy|processing|fetching|submitting|saving|pending|sending|loading|deleting|uploading|preparing|retrying|mutating)$/i;
const compound =
  /(?:Adding|Busy|Processing|Fetching|Submitting|Saving|Pending|Sending|Loading|Deleting|Uploading|Preparing|Retrying|Mutating)$|^(?:isFetching|loading|fetching|adding|busy|processing|submitting|saving|sending|deleting|uploading|retrying)[A-Z]/;

/** pyfltr: allow-comment @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      busy: "処理中もフォーカスを保つため、disabledには入力などの前提条件だけを渡し、処理中はbusyを使う。送信側でも再送を止める。例外は抑止コメントに理由を書く。",
    },
  },
  create(context) {
    return {
      SvelteElement(node) {
        const name = node.name.name;
        const prop = name === "ConfirmDialog" ? "confirmDisabled" : "disabled";
        if (
          !["Button", "IconButton", "CancelButton", "ConfirmDialog"].includes(
            name,
          )
        )
          return;
        for (const attr of node.startTag.attributes) {
          if (attr.type !== "SvelteAttribute" || attr.key.name !== prop)
            continue;
          const busy = attr.value.some(
            (part) =>
              part.type === "SvelteMustacheTag" &&
              context.sourceCode
                .getTokens(part.expression)
                .some(
                  (token, index, tokens) =>
                    (token.type === "Identifier" &&
                      (processing.test(token.value) ||
                        compound.test(token.value))) ||
                    (token.type === "String" &&
                      ["kind", "status", "state", "phase"].includes(
                        tokens[index - 2]?.value,
                      ) &&
                      processing.test(token.value.slice(1, -1))),
                ),
          );
          if (busy) context.report({ node: attr, messageId: "busy" });
        }
      },
    };
  },
};
