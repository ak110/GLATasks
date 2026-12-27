<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { UI_LAYERS, errorToneClass } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import {
        getToasts,
        dismissToast,
    } from "#lib/client/ui/toast-store.svelte.ts";
    import { dialogNoticeLayer } from "#lib/client/ui/notification-layer.ts";

    // pyfltr: allow-comment — 同じ失敗を続けた時に積み重なると、押し直すボタンを隠す。文が同じ通知は最後の1件だけを出す。
    const toasts = $derived([
        ...new Map(getToasts().map((toast) => [toast.message, toast])).values(),
    ]);

    function close(message: string) {
        for (const toast of getToasts())
            if (toast.message === message) dismissToast(toast.id);
    }
</script>

{#if toasts.length > 0}
    <div
        popover="manual"
        {@attach dialogNoticeLayer}
        class="pointer-events-none fixed inset-auto right-0 bottom-0 m-0 flex max-h-dvh max-w-full flex-col gap-2 overflow-y-auto border-0 bg-transparent p-4 data-in-dialog:static data-in-dialog:mx-6 data-in-dialog:mb-3 data-in-dialog:max-h-[40dvh] data-in-dialog:shrink-0 data-in-dialog:p-0 data-in-dialog:first:mt-6 sm:[body:has(#add-list-title)_&]:bottom-16 sm:[body:has(#add-list-title)_&]:max-h-[calc(100dvh-4rem)] [body:has([data-list-pane])_&]:bottom-16 [body:has([data-list-pane])_&]:max-h-[calc(100dvh-4rem)] {UI_LAYERS.notification}"
    >
        {#each toasts as toast (toast.id)}
            <div
                class="rounded-block shadow-overlay pointer-events-auto flex shrink-0 items-center gap-2 border {errorToneClass}"
                role="alert"
                data-testid="toast-error"
            >
                <span class="min-w-0 flex-1 px-4 py-3 text-base wrap-anywhere">
                    {toast.message}
                </span>
                <IconButton
                    tone="inherit"
                    class="mr-2 shrink-0"
                    aria-label="エラー通知を閉じる"
                    title="エラー通知を閉じる"
                    onclick={() => close(toast.message)}
                >
                    <Icon name="close" />
                </IconButton>
            </div>
        {/each}
    </div>
{/if}
