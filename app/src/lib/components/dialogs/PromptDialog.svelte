<script lang="ts">
    import Button from "#lib/components/ui/Button.svelte";
    import { dialogInputClass } from "#lib/components/ui/styles.ts";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    interface Props {
        open: boolean;
        title?: string;
        inputLabel: string;
        placeholder?: string;
        defaultValue?: string;
        submitLabel: string;
        cancelLabel?: string;
        onSubmit: (value: string) => void | Promise<void>;
        onCancel: () => void;
        validator?: (value: string) => string | null;
    }

    let {
        open,
        title,
        inputLabel,
        placeholder = "",
        defaultValue = "",
        submitLabel,
        cancelLabel = "キャンセル",
        onSubmit,
        onCancel,
        validator,
    }: Props = $props();

    const inputId = $props.id();
    let inputValue = $state("");
    let inputEl = $state<HTMLInputElement | null>(null);

    const validationError = $derived(validator ? validator(inputValue) : null);

    let prevOpen = $state(false);
    $effect(() => {
        if (open && !prevOpen) {
            inputValue = defaultValue;
            queueMicrotask(() => {
                inputEl?.focus();
                inputEl?.select();
            });
        }
        prevOpen = open;
    });

    function handleSubmit() {
        if (validationError !== null) return;
        onSubmit(inputValue);
    }
</script>

<Dialog
    {open}
    {title}
    widthClass="max-w-sm"
    onClose={onCancel}
    initialFocus={() => inputEl}
    label="入力ダイアログ"
>
    <div class="p-6">
        <label
            class="mb-1 block text-base text-gray-700 dark:text-gray-200"
            for={inputId}
        >
            {inputLabel}
        </label>
        <input
            id={inputId}
            bind:this={inputEl}
            bind:value={inputValue}
            type="text"
            {placeholder}
            onkeydown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    handleSubmit();
                }
            }}
            class="w-full {dialogInputClass}"
        />
        {#if validationError}
            <p class="mt-1 text-base text-red-600 dark:text-red-400">
                {validationError}
            </p>
        {/if}
        <div class="mt-6 flex justify-end gap-2">
            <Button onclick={onCancel} variant="secondary" size="lg">
                {cancelLabel}
            </Button>
            <Button
                onclick={handleSubmit}
                disabled={validationError !== null}
                variant="primary"
                size="lg"
            >
                {submitLabel}
            </Button>
        </div>
    </div>
</Dialog>
