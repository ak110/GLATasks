<script lang="ts">
    import Button from "./Button.svelte";
    import {
        connectivityState,
        openAuthWindow,
    } from "#lib/client/sse/connection-recovery.svelte.ts";
    import ReloadBanner from "./ReloadBanner.svelte";
</script>

{#snippet authAction()}
    <Button variant="banner" onclick={() => openAuthWindow()}>
        認証画面を開く
    </Button>
{/snippet}

{#if connectivityState.notice !== "none"}
    <ReloadBanner
        testId="connectivity-recovery-banner"
        showReloadButton={connectivityState.notice === "auth-fallback"}
        actions={authAction}
    >
        {#if connectivityState.notice === "auth-required"}Wi-Fiなどの認証が必要です。{:else if connectivityState.notice === "auth-fallback"}Wi-Fiなどの認証が必要です。別ウィンドウで認証できない場合は再読み込みしてください（入力中の内容が消える場合があります）。{:else}接続できません。タスクと記録の追加・変更は端末に保存し、回復後に自動で送ります。Wi-Fiなどの認証が必要なら認証してください。{/if}
    </ReloadBanner>
{/if}
