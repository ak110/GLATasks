import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import ts from "typescript-eslint";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import busyButton from "./eslint-rules/busy-button.js";
import irreversibleAction from "./eslint-rules/irreversible-action.js";
import sharedUi from "./eslint-rules/shared-ui.js";

const glatasks = {
  // pyfltr: allow-comment — ESLintのキャッシュは設定のJSON化で無効化を判定するため、カスタムルール実装の変更を反映する。
  meta: { name: "glatasks", version: hashCustomRules() },
  rules: {
    "busy-button": busyButton,
    "shared-ui": sharedUi,
    "irreversible-action": irreversibleAction,
  },
};

export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs["flat/recommended"],
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    languageOptions: {
      parserOptions: { parser: ts.parser },
    },
  },
  {
    files: ["app/src/**/*.svelte"],
    ignores: [
      "app/src/lib/components/ui/**",
      "app/src/lib/components/layout/**",
    ],
    plugins: { glatasks },
    rules: { "glatasks/shared-ui": "error" },
  },
  {
    files: ["app/src/**/*.svelte"],
    plugins: { glatasks },
    rules: {
      "glatasks/busy-button": "error",
      "glatasks/irreversible-action": "error",
    },
  },
  {
    // 再読み込みと完全な画面遷移の検出。通信断の間はService Workerのオフライン画面へ移り、表示中の画面を失う。
    // 自動処理へ書くと、AndroidのPWAで復帰直後の通信断のようにオフライン画面へ切り替わる原因になる。
    files: ["app/src/**/*.{js,ts,svelte}"],
    ignores: ["app/src/**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...fullNavigationSelectors().map((selector) => ({
          selector,
          message:
            "再読み込み・完全な画面遷移は、通信断の間はService Workerのオフライン画面へ移り、表示中の画面を失う。通信断でも実行してよい理由を抑止コメント（eslint-disable-next-line no-restricted-syntax -- <理由>）に書くか、処置を変える。",
        })),
      ],
    },
  },
  {
    files: [
      "app/src/routes/**/*.{ts,svelte}",
      "app/src/lib/server/trpc.ts",
      "app/src/lib/server/mcp/**/*.ts",
    ],
    ignores: [
      "**/*.test.ts",
      "app/src/routes/auth/login/+page.server.ts",
      "app/src/routes/auth/regist_user/+page.server.ts",
      "app/src/routes/account/security/+page.server.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/api/*"],
              message:
                "更新通知と戻り値の変換を共有するため、operationsを呼び出してください。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["app/src/lib/server/api/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/operations", "**/operations/*"],
              message:
                "apiはDB操作を担当します。通知は呼び出し元のoperationsに置いてください。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["chrome_extension/**/*.js"],
    ...ts.configs.disableTypeChecked,
  },
  {
    ignores: [
      "app/.svelte-kit/**",
      "app/build/**",
      "node_modules/**",
      ".cache/**",
      "docs/**",
    ],
  },
];

function fullNavigationSelectors() {
  const isLocation =
    ":matches([object.type='Identifier'][object.name='location'], [object.type='MemberExpression'][object.property.name='location'][object.object.name=/^(window|globalThis)$/])";
  return [
    `CallExpression > MemberExpression.callee${isLocation}[property.name=/^(reload|assign|replace)$/]`,
    `AssignmentExpression > MemberExpression.left${isLocation}[property.name='href']`,
  ];
}

function hashCustomRules() {
  const rulesDir = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "eslint-rules",
  );
  const hash = crypto.createHash("sha256");
  for (const name of fs.readdirSync(rulesDir).sort()) {
    const filePath = path.join(rulesDir, name);
    if (!fs.statSync(filePath).isFile()) continue;
    const content = fs.readFileSync(filePath);
    hash.update(`${name}\0${content.length}\0`);
    hash.update(content);
  }
  return hash.digest("hex");
}
