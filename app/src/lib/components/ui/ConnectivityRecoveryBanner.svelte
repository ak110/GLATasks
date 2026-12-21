<script lang="ts">
    import {
        connectivityState,
        openAuthWindow,
    } from "#lib/client/sse/connection-recovery.svelte.ts";
    import ReloadBanner from "./ReloadBanner.svelte";
</script>

{#snippet authAction(buttonClass: string)}
    <button type="button" class={buttonClass} onclick={() => openAuthWindow()}>
        認証画面を開く
    </button>
{/snippet}

{#if connectivityState.notice !== "none"}
    <ReloadBanner
        testId="connectivity-recovery-banner"
        showReloadButton={connectivityState.notice === "auth-fallback"}
        actions={authAction}
    >
        {#if connectivityState.notice === "auth-required"}Wi-Fiなどの認証が必要です。{:else if connectivityState.notice === "auth-fallback"}Wi-Fiなどの認証が必要です。別ウィンドウで認証できない場合は再読み込みしてください（入力中の内容が消える場合があります）。{:else}サーバーに接続できていません。接続が回復するまで保存できない場合があります。Wi-Fiなどの認証が必要な場合は認証してください。{/if}
    </ReloadBanner>
{/if}
