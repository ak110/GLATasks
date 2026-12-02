<script lang="ts">
    import { dialogInputClass } from "#lib/components/ui/styles.ts";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    interface Props {
        open: boolean;
        title?: string;
        inputLabel: string;
        placeholder?: string;
        defaultValue?: string;
        submitLabel?: string;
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
        submitLabel = "OK",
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
            <button
                onclick={onCancel}
                class="cursor-pointer rounded bg-gray-100 px-6 py-2 text-gray-700 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
            >
                {cancelLabel}
            </button>
            <button
                onclick={handleSubmit}
                disabled={validationError !== null}
                class="cursor-pointer rounded bg-blue-600 px-6 py-2 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
                {submitLabel}
            </button>
        </div>
    </div>
</Dialog>
