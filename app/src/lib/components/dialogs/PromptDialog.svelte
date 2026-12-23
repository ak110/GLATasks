<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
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

    function handleSubmit(event: SubmitEvent) {
        event.preventDefault();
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
    <form onsubmit={handleSubmit}>
        <label class={fieldLabelClass} for={inputId}>
            {inputLabel}
        </label>
        <input
            id={inputId}
            bind:this={inputEl}
            bind:value={inputValue}
            type="text"
            {placeholder}
            class="w-full {inputClass}"
        />
        {#if validationError}
            <p class="mt-1 {errorTextClass}">
                {validationError}
            </p>
        {/if}
        <DialogActions>
            <Button onclick={onCancel} variant="secondary" size="lg">
                {cancelLabel}
            </Button>
            <Button
                type="submit"
                disabled={validationError !== null}
                variant="primary"
                size="lg"
            >
                {submitLabel}
            </Button>
        </DialogActions>
    </form>
</Dialog>
