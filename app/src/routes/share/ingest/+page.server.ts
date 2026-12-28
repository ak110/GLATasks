import { formatLocalIso } from "#lib/date-time.ts";
import { fail, redirect } from "@sveltejs/kit";
import * as operations from "#lib/server/operations/index.ts";
import { getErrorStatus, getPublicError } from "#lib/server/api-errors.ts";
import { z } from "zod";
import { SendTaskCreateSchema, TagInfoSchema } from "#lib/schemas.ts";
import { buildShareInitialText } from "#lib/server/share-ingest.ts";
import { getEnv } from "#lib/server/env.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, url, fetch }) => {
  if (!locals.user_id) redirect(302, "/auth/login");
  const [initialText, lists] = await Promise.all([
    buildShareInitialText(
      {
        title: url.searchParams.get("title") ?? "",
        text: url.searchParams.get("text") ?? "",
        url: url.searchParams.get("url") ?? "",
      },
      {
        fetch,
        log: (message) =>
          console.info(
            `${formatLocalIso(new Date())} INFO [share/ingest] ${message}`,
          ),
        deeplApiKey: getEnv().DEEPL_API_KEY?.trim() || undefined,
      },
    ),
    operations.lists.list({ userId: locals.user_id }, "active"),
  ]);
  return { initialText, lists };
};

export const actions: Actions = {
  default: async ({ request, locals, url }) => {
    const data = await request.formData();
    if (!locals.user_id) redirect(302, "/auth/login");
    const listId = Number(data.get("list_id"));
    const text = data.get("text");

    const rawTags = data.get("tags");
    let tags: unknown = [];
    let tagsBroken = false;
    if (rawTags !== null) {
      try {
        tags = JSON.parse(String(rawTags));
      } catch {
        tagsBroken = true;
      }
    }
    // pyfltr: allow-comment — 失敗しても、利用者が直した内容を入力欄へ戻す。
    const input = {
      text: String(text ?? ""),
      listId,
      tags: z.array(TagInfoSchema).safeParse(tags).data ?? [],
      isTodo: data.get("kind") === "todo",
    };
    if (tagsBroken)
      return fail(400, {
        error: "タグとTODOの指定を確認してください。",
        input,
      });
    const parsed = SendTaskCreateSchema.safeParse({
      requestId: data.get("request_id") ?? undefined,
      listId,
      text,
      tags,
      kind: data.get("kind") ?? "normal",
    });
    if (!parsed.success) {
      if (
        parsed.error.issues.some(
          (issue) => issue.path[0] === "tags" || issue.path[0] === "kind",
        )
      ) {
        return fail(400, {
          error: "タグとTODOの指定を確認してください。",
          input,
        });
      }
      return fail(400, {
        error:
          "入力内容が不正です。共有するテキストを1文字以上入力し、追加先のリストを選んでください。",
        input,
      });
    }

    if (
      parsed.data.requestId &&
      data.get("user_id") !== String(locals.user_id)
    ) {
      return fail(403, {
        error:
          "別のユーザーでログインしています。元のユーザーでログインし直してください。",
        input,
      });
    }
    try {
      await operations.tasks.create(
        { userId: locals.user_id, tabId: null },
        parsed.data,
      );
    } catch (e) {
      return fail(getErrorStatus(e), {
        error: getPublicError(e).message,
        input,
      });
    }

    if (url.searchParams.get("in_popup") === "1") {
      return { added: { listId } };
    }
    redirect(303, "/#" + listId);
  },
};
