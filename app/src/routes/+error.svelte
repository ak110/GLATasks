<script lang="ts">
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
</script>

<svelte:head>
    <title>エラー {page.status} - GLATasks</title>
</svelte:head>

<main
    class="mx-auto w-full max-w-md px-4 py-10 text-gray-800 dark:text-gray-100"
>
    <h1 class="mb-2 text-xl font-semibold">{page.status}</h1>
    <p class="mb-6">{page.error?.message}</p>
    <a href={resolve("/")} class="text-blue-600 underline dark:text-blue-400">
        タスク画面へ戻る
    </a>
</main>
