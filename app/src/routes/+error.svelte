<script lang="ts">
    import { linkClass } from "#lib/components/ui/styles.ts";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
</script>

<svelte:head>
    <title>エラー {page.status} - GLATasks</title>
</svelte:head>

<CardPage title="エラー {page.status}">
    <p>
        {page.status === 404 ? "ページが見つかりません。" : page.error?.message}
    </p>
    {#snippet footer()}<a href={resolve("/")} class={linkClass}>
            タスク画面へ戻る
        </a>{/snippet}
</CardPage>
