<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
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
    }: Props = $props();

    const inputId = $props.id();
    let inputValue = $state("");
    let inputEl = $state<HTMLInputElement | null>(null);

    let error = $state("");
    let submitting = $state.raw<symbol>();

    let prevOpen = $state(false);
    $effect(() => {
        if (open && !prevOpen) {
            inputValue = defaultValue;
            error = "";
            submitting = undefined;
            queueMicrotask(() => {
                inputEl?.focus();
                inputEl?.select();
            });
        }
        prevOpen = open;
    });

    async function handleSubmit(event: SubmitEvent) {
        event.preventDefault();
        if (submitting) return;
        const value = inputValue.trim();
        if (!value) {
            error = `${inputLabel}を入力してください。`;
            inputEl?.focus();
            return;
        }
        const request = Symbol();
        submitting = request;
        try {
            await onSubmit(value);
        } finally {
            if (submitting === request) submitting = undefined;
        }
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
            oninput={() => (error = "")}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? `${inputId}-error` : undefined}
            type="text"
            {placeholder}
            class="w-full {inputClass}"
        />
        {#if error}
            <p id="{inputId}-error" role="alert" class="mt-1 {errorTextClass}">
                {error}
            </p>
        {/if}
        <DialogActions>
            <BusyIndicator busy={submitting !== undefined} label="保存中" />
            <Button onclick={onCancel} variant="secondary" size="lg">
                {cancelLabel}
            </Button>
            <Button
                type="submit"
                disabled={submitting !== undefined}
                variant="primary"
                size="lg"
            >
                {submitLabel}
            </Button>
        </DialogActions>
    </form>
</Dialog>
