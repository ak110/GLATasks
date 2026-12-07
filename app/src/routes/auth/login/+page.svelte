<script lang="ts">
    import type { ActionData } from "./$types";
    import AuthCard from "#lib/components/layout/AuthCard.svelte";
    import PasskeyAuth from "#lib/components/layout/PasskeyAuth.svelte";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";

    interface Props {
        form: ActionData;
    }

    let { form }: Props = $props();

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
        <button
            type="submit"
            class="w-full cursor-pointer rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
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
