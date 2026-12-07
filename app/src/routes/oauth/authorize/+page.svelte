<script lang="ts">
    import type { PageData } from "./$types";

    interface Props {
        data: PageData;
    }

    let { data }: Props = $props();

    const errorReasons: Record<string, string> = {
        unknown_client: "このクライアントは登録されていません。",
        invalid_redirect_uri:
            "戻り先のURLがクライアントの登録内容と一致しません。",
    };
</script>

<svelte:head>
    <title>
        {data.error ? "認可リクエストエラー" : "アクセスの許可"} - GLATasks
    </title>
</svelte:head>

<div
    class="mx-auto mt-20 max-w-md rounded border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800"
>
    {#if data.error}
        <h1 class="mb-4 text-xl font-semibold text-red-600 dark:text-red-400">
            認可リクエストエラー
        </h1>
        <p class="text-gray-700 dark:text-gray-200">
            {errorReasons[data.error] ?? "認可リクエストの内容が不正です。"}
            MCPクライアントから接続をやり直してください。
        </p>
        <p class="mt-2 text-base text-gray-500 dark:text-gray-400">
            エラー: {data.error}
        </p>
    {:else if data.params}
        <h1 class="mb-4 text-xl font-semibold text-gray-800 dark:text-gray-100">
            アクセスを許可しますか
        </h1>
        <p class="mb-4 text-gray-700 dark:text-gray-200">
            <strong>{data.clientName}</strong>
            が GLATasks のあなたのデータへアクセスしようとしています。
        </p>
        <p class="mb-6 text-base text-gray-500 dark:text-gray-400">
            リスト・タスク・タイマーの読み書きが可能になります。
            心当たりがない場合は許可しないでください。
        </p>
        <form method="POST" class="flex justify-end gap-3">
            <button
                type="submit"
                name="decision"
                value="deny"
                data-testid="oauth-deny"
                class="cursor-pointer rounded bg-gray-100 px-4 py-2 text-base text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
            >
                拒否
            </button>
            <button
                type="submit"
                name="decision"
                value="allow"
                class="cursor-pointer rounded bg-blue-600 px-4 py-2 text-base font-semibold text-white hover:bg-blue-700"
            >
                許可
            </button>
        </form>
    {/if}
</div>
