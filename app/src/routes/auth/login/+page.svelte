<script lang="ts">
    import { onMount, untrack } from "svelte";
    import type { ActionData } from "./$types";
    import AuthCard from "#lib/components/layout/AuthCard.svelte";
    import PasskeyAuth from "#lib/components/layout/PasskeyAuth.svelte";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";

    interface Props {
        form: ActionData;
    }

    let { form }: Props = $props();

    const retryAfterSeconds = untrack(() => form?.retryAfterSeconds ?? 0);
    let remaining = $state(retryAfterSeconds);
    let announcement = $state("");
    let counting = $state(false);
    onMount(() => {
        if (!retryAfterSeconds) return;
        const end = performance.now() + retryAfterSeconds * 1000;
        counting = true;
        announcement = `あと${retryAfterSeconds}秒で再び試せます。`;
        const timer = setInterval(() => {
            remaining = Math.max(
                0,
                Math.ceil((end - performance.now()) / 1000),
            );
            if (remaining > 0) return;
            clearInterval(timer);
            announcement = "もう一度試せます。";
        }, 250);
        return () => clearInterval(timer);
    });

    let registerQuery = $derived.by(() => {
        const returnTo = page.url.searchParams.get("returnTo");
        return returnTo ? `?${new URLSearchParams({ returnTo })}` : "";
    });
</script>

<svelte:head>
    <title>ログイン - GLATasks</title>
</svelte:head>

<AuthCard title="GLATasksにログイン" error={form?.error}>
    <PasskeyAuth mode="login" />
    <a
        href="{resolve('/auth/recover')}{registerQuery}"
        class="text-blue-600 underline dark:text-blue-400"
    >
        パスキーを失った場合の復旧
    </a>
    <div class="my-5 border-t border-gray-200 dark:border-gray-700"></div>
    <h2 class="mb-3 font-semibold">パスワードでログイン</h2>
    <form method="POST">
        <div class="mb-4">
            <label
                class="mb-1 block cursor-pointer font-medium text-gray-700 dark:text-gray-200"
                for="user"
            >
                ユーザーID
            </label>
            <input
                id="user"
                name="user"
                type="text"
                required
                defaultValue={form?.user ?? ""}
                autocomplete="username webauthn"
                class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            />
        </div>
        <div class="mb-6">
            <label
                class="mb-1 block cursor-pointer font-medium text-gray-700 dark:text-gray-200"
                for="password"
            >
                パスワード
            </label>
            <input
                id="password"
                name="password"
                type="password"
                required
                autocomplete="current-password"
                class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            />
        </div>
        {#if retryAfterSeconds}
            <p
                class="mb-3 text-gray-700 dark:text-gray-200"
                aria-hidden={counting}
                data-testid="login-wait"
            >
                {remaining > 0
                    ? `あと${remaining}秒で再び試せます。`
                    : "もう一度試せます。"}
            </p>
        {/if}
        <p class="sr-only" role="status">{announcement}</p>
        <button
            type="submit"
            disabled={counting && remaining > 0}
            class="w-full cursor-pointer rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-default disabled:opacity-50"
        >
            ログイン
        </button>
    </form>
    {#snippet footer()}
        <p class="mt-4 text-center text-gray-600 dark:text-gray-300">
            アカウントをお持ちでない方は
            <a
                href="{resolve('/auth/regist_user')}{registerQuery}"
                class="text-blue-600 hover:underline dark:text-blue-400"
            >
                登録
            </a>
        </p>
    {/snippet}
</AuthCard>
