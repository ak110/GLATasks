import type { ShowType } from "#lib/schemas.ts";

// pyfltr: allow-comment — 検索語がサーバーの記録に残らないよう、サーバーへ送られない`#`の後に置く。
export interface MainView {
  listId: number | null;
  showType: ShowType;
  query: string;
  page: number;
}

export function parseMainHash(hash: string): MainView {
  const [list = "", ...rest] = hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(rest.join("?"));
  const show = params.get("show");
  return {
    listId: positiveInteger(list),
    showType: show === "archived" || show === "all" ? show : "active",
    query: params.get("q") ?? "",
    page: (positiveInteger(params.get("page") ?? "") ?? 1) - 1,
  };
}

export function formatMainHash(view: MainView): string {
  const params = new URLSearchParams();
  if (view.showType !== "active") params.set("show", view.showType);
  if (view.query) params.set("q", view.query);
  if (view.page > 0) params.set("page", String(view.page + 1));
  const search = params.size > 0 ? `?${params}` : "";
  const body = `${view.listId ?? ""}${search}`;
  return body && `#${body}`;
}

function positiveInteger(text: string): number | null {
  const value = /^\d+$/.test(text) ? Number(text) : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
