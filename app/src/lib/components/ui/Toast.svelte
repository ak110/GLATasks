<script lang="ts">
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import {
        getToasts,
        dismissToast,
    } from "#lib/client/ui/toast-store.svelte.ts";
    import { UI_LAYERS } from "#lib/components/ui/styles.ts";
    import { notificationLayer } from "#lib/client/ui/notification-layer.ts";

    const toasts = $derived(getToasts());
</script>

{#if toasts.length > 0}
    <div
        popover="manual"
        {@attach notificationLayer}
        class="fixed inset-auto right-4 bottom-4 m-0 flex flex-col gap-2 overflow-visible border-0 bg-transparent p-0 {UI_LAYERS.notification}"
    >
        {#each toasts as toast (toast.id)}
            <div
                class="flex items-center gap-2 rounded-lg bg-red-100 text-red-800 shadow-lg dark:bg-red-900/40 dark:text-red-400"
                role="alert"
                data-testid="toast-error"
            >
                <span class="px-4 py-3 text-base">{toast.message}</span>
                <IconButton
                    tone="inherit"
                    class="mr-2"
                    aria-label="エラー通知を閉じる"
                    title="エラー通知を閉じる"
                    onclick={() => dismissToast(toast.id)}
                >
                    ✕
                </IconButton>
            </div>
        {/each}
    </div>
{/if}
