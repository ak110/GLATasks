<script lang="ts">
    import { linkClass } from "#lib/components/ui/styles.ts";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import PasskeyAuth from "#lib/components/layout/PasskeyAuth.svelte";
    import { page } from "$app/state";
    import { resolve } from "$app/paths";
</script>

<svelte:head>
    <title>アカウントの復旧 - GLATasks</title>
</svelte:head>

<CardPage title="アカウントの復旧">
    <p>登録済みのパスキーと以前の復旧コードは使えなくなります。</p>
    <PasskeyAuth mode="recover" />
    {#snippet footer()}<a
            href={page.url.search
                ? `${resolve("/auth/login")}?${page.url.search.slice(1)}`
                : resolve("/auth/login")}
            class={linkClass}
        >
            ログインへ戻る
        </a>{/snippet}
</CardPage>
