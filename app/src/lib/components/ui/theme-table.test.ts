import { readFileSync, globSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TAG_COLOR_KEYS } from "#lib/tag-palette.ts";
import { FAVICON_BADGE_COLOR } from "./styles.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const css = readFileSync(path.join(root, "app.css"), "utf8");

function colors(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+): (#[0-9a-f]{6});/g)].map(
      ([, name, value]) => [name, value],
    ),
  );
}
const light = colors(css.slice(css.indexOf("@theme"), css.indexOf(":root {")));
const dark = { ...light, ...colors(css.slice(css.indexOf(":root.dark"))) };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const s = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const textPairs = [
  ...["body", "sub", "hint", "primary", "danger"].flatMap((text) =>
    ["page", "surface", "hover"].map((ground) => [text, ground]),
  ),
  ["body", "primary-quiet"],
  ["primary", "primary-quiet"],
  ["body", "success-quiet"],
  ["body", "warning-quiet"],
  ["danger", "danger-quiet"],
  ["success", "success-quiet"],
  ["warning", "warning-quiet"],
  ["on-primary", "primary"],
  ["on-primary", "primary-hover"],
  ["on-danger", "danger-fill"],
  ["on-danger", "danger-fill-hover"],
  ["surface", "body"],
  ...TAG_COLOR_KEYS.map((key) => [`tag-${key}-text`, `tag-${key}`]),
];

describe("値の表", () => {
  it.each([
    ["明", light],
    ["暗", dark],
  ])("%sの配色で、文字は4.5、欄の枠は3以上の対比がある", (_, table) => {
    const low = [
      ...textPairs.map(([a, b]) => [a, b, 4.5] as const),
      ...["page", "surface"].map((b) => ["control", b, 3] as const),
    ].filter(([a, b, min]) => contrast(table[a], table[b]) < min);
    expect(low).toEqual([]);
  });

  it("画面は、表にない色・大きさ・角丸・影と、文字のアイコンを使わない", () => {
    const outside =
      /(?<![\w-])(?:(?:bg|text|border(?:-[trblxy])?|ring|outline|placeholder|fill|stroke)-(?:(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|white|black|\[#)|text-(?:xs|lg|[5-9]xl)|rounded(?:-(?:xs|sm|md|lg|xl|\dxl))?|shadow(?:-(?:xs|sm|md|lg|xl|\dxl))?)(?=[\s"'`:/])/u;
    const pictograph = /[▲▼▾▶⋮⋯⠿✕✏×]|\p{Extended_Pictographic}/u;
    const found = globSync("**/*.{svelte,ts}", { cwd: root })
      .filter((file) => !/\.test\.|\/server\//.test(file))
      .flatMap((file) =>
        readFileSync(path.join(root, file), "utf8")
          .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")
          .split("\n")
          .filter(
            (line) =>
              (/["'`]/.test(line) && outside.test(line)) ||
              (file.endsWith(".svelte") &&
                pictograph.test(line.replaceAll("kcal × ", ""))),
          )
          .map((line) => `${file}: ${line.trim()}`),
      );
    expect(found).toEqual([]);
  });

  it("共通のCSSを使えないオフライン画面・マニフェスト・ファビコンの印も、表の色だけを使う", () => {
    const copied = [
      "routes/offline.html/+server.ts",
      "../static/manifest.webmanifest",
    ].flatMap(
      (file) =>
        readFileSync(path.join(root, file), "utf8").match(
          /#[0-9a-f]{3,6}\b/gi,
        ) ?? [],
    );
    const table = [...Object.values(light), ...Object.values(dark)];
    expect(copied.length).toBeGreaterThan(0);
    expect(FAVICON_BADGE_COLOR).toBe(light["danger-fill"]);
    expect(copied.filter((color) => !table.includes(color))).toEqual([]);
  });
});
