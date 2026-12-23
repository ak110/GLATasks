<script lang="ts">
    import Button from "#lib/components/ui/Button.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    interface Props {
        open: boolean;
        title?: string;
        message: string;
        confirmLabel: string;
        cancelLabel?: string;
        confirmDisabled?: boolean;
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
        variant = "default",
        onConfirm,
        onCancel,
    }: Props = $props();

    let cancelButtonEl = $state<HTMLButtonElement | null>(null);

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
    label="確認ダイアログ"
>
    <div class="p-6">
        <p class="text-gray-700 dark:text-gray-200">{message}</p>
        <div class="mt-6 flex justify-end gap-2">
            <Button
                bind:element={cancelButtonEl}
                onclick={onCancel}
                variant="secondary"
                size="lg"
            >
                {cancelLabel}
            </Button>
            <Button
                onclick={onConfirm}
                disabled={confirmDisabled}
                variant={variant === "danger" ? "danger" : "primary"}
                size="lg"
            >
                {confirmLabel}
            </Button>
        </div>
    </div>
</Dialog>
