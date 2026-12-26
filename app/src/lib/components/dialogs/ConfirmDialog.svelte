<script lang="ts">
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    interface Props {
        open: boolean;
        title: string;
        message: string;
        confirmLabel: string;
        cancelLabel?: string;
        confirmDisabled?: boolean;
        busyLabel?: string;
        variant?: "default" | "danger";
        onConfirm: () => void | Promise<void>;
        onCancel: () => void;
    }

    let {
        open,
        title,
        message,
        confirmLabel,
        cancelLabel = "キャンセル",
        confirmDisabled = false,
        busyLabel,
        variant = "default",
        onConfirm,
        onCancel,
    }: Props = $props();

    let cancelButtonEl = $state<HTMLButtonElement | null>(null);
    const busy = $derived(busyLabel !== undefined);

    let prevOpen = $state(false);
    $effect(() => {
        if (open && !prevOpen) {
            queueMicrotask(() => cancelButtonEl?.focus());
        }
        prevOpen = open;
    });
</script>

<Dialog
    {open}
    {title}
    widthClass="max-w-sm"
    onClose={onCancel}
    initialFocus={() => cancelButtonEl}
>
    <p class="text-body wrap-anywhere">{message}</p>
    <DialogActions {busy} {busyLabel}>
        <Button
            bind:element={cancelButtonEl}
            aria-label={busy ? "確認を閉じる" : undefined}
            onclick={onCancel}
            variant="secondary"
            size="lg"
        >
            {#if busy}
                <span class="min-w-[5em]">閉じる</span>
            {:else}
                {cancelLabel}
            {/if}
        </Button>
        <Button
            onclick={busy ? undefined : onConfirm}
            {busy}
            disabled={confirmDisabled}
            variant={variant === "danger" ? "danger" : "primary"}
            size="lg"
        >
            {confirmLabel}
        </Button>
    </DialogActions>
</Dialog>
