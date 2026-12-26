import type { TagInfo, TagColorKey } from "./types";
import { TAG_COLOR_KEYS } from "./types";

export { TAG_COLOR_KEYS };
export type { TagColorKey };

const COLOR_CLASS_MAP: Record<TagColorKey, string> = {
  amber: "bg-tag-amber text-tag-amber-text",
  sky: "bg-tag-sky text-tag-sky-text",
  emerald: "bg-tag-emerald text-tag-emerald-text",
  yellow: "bg-tag-yellow text-tag-yellow-text",
  blue: "bg-tag-blue text-tag-blue-text",
  red: "bg-tag-red text-tag-red-text",
  pink: "bg-tag-pink text-tag-pink-text",
  slate: "bg-tag-slate text-tag-slate-text",
};

export function getTagColorClass(color: string): string {
  return COLOR_CLASS_MAP[color as TagColorKey] ?? COLOR_CLASS_MAP.slate;
}

function hashString(s: string): number {
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function pickTagColor(
  name: string,
  usedColors: readonly string[],
): TagColorKey {
  const used = new Set(usedColors);
  const unused = TAG_COLOR_KEYS.filter((c) => !used.has(c));
  const pool = unused.length > 0 ? unused : TAG_COLOR_KEYS;
  return pool[hashString(name) % pool.length];
}

export function withTag(
  tags: TagInfo[],
  input: string,
  presetColor?: TagColorKey,
): TagInfo[] {
  const name = input.trim();
  if (!name || tags.some((tag) => tag.name === name)) return tags;
  return [...tags, { name, color: presetColor ?? resolveTagColor(name, tags) }];
}

export function resolveTagColor(
  name: string,
  existing: readonly TagInfo[],
): TagColorKey {
  const trimmed = name.trim();
  const sameName = existing.find((t) => t.name === trimmed);
  if (sameName) return sameName.color;
  return pickTagColor(
    trimmed,
    existing.map((t) => t.color),
  );
}
