import type { TagInfo } from "./types";

export function compareTagName(a: TagInfo, b: TagInfo): number {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

export function collectTagCandidates(
  tasks: readonly { tags: readonly TagInfo[] }[],
): TagInfo[] {
  const seen = new Map<string, TagInfo>();
  for (const task of tasks) {
    for (const tag of task.tags) {
      if (!seen.has(tag.name)) seen.set(tag.name, tag);
    }
  }
  return [...seen.values()].sort(compareTagName);
}
