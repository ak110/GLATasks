<script lang="ts" generics="T extends object">
    import type { Snippet } from "svelte";
    import {
        errorTextClass,
        fieldLabelClass,
        labelTextClass,
        sideFieldClass,
        sideFieldsClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
    import type { Draft } from "#lib/client/ui/drafts.svelte.ts";

    interface CalorieFormField {
        id: string;
        label: string;
        input: Snippet;
        showLabelWhenStacked?: boolean;
        error?: string;
        errorId?: string;
    }

    interface Props {
        editing: boolean;
        editTitle: string;
        editError: string | undefined;
        addLabel: string;
        addGridClass: string;
        addDraft: Draft<T>;
        editDraft: Draft<T>;
        describeForm: (value: T) => string;
        fields: CalorieFormField[];
        onSubmit: (event: SubmitEvent) => void;
        onCloseEdit: () => void;
        onDiscardAdd?: () => void;
        addForm?: HTMLFormElement;
        editForm?: HTMLFormElement;
        datalist?: Snippet;
        addAfter?: Snippet;
        editAfter?: Snippet;
        editAside?: Snippet;
        editDialogs?: Snippet;
    }

    let {
        editing,
        editTitle,
        editError,
        addLabel,
        addGridClass,
        addDraft,
        editDraft,
        describeForm,
        fields,
        onSubmit,
        onCloseEdit,
        onDiscardAdd,
        addForm = $bindable(),
        editForm = $bindable(),
        datalist,
        addAfter,
        editAfter,
        editAside,
        editDialogs,
    }: Props = $props();
</script>

{#if !editing}
    <DraftRestore
        draft={addDraft}
        focus={() => addForm?.querySelector("input")}
        class="mb-3"
    />
    <form
        bind:this={addForm}
        data-draft
        class="mb-4 grid items-start gap-2 {addGridClass}"
        onsubmit={onSubmit}
    >
        {#each fields as field (field.id)}
            {#if field.errorId || field.showLabelWhenStacked}
                <div
                    class={[
                        "min-w-0",
                        !field.showLabelWhenStacked && "compact:col-span-full",
                    ]}
                >
                    <label
                        class={field.showLabelWhenStacked
                            ? `${fieldLabelClass} roomy:sr-only`
                            : "sr-only"}
                        for={field.id}
                    >
                        {field.label}
                    </label>
                    {@render field.input()}
                    {#if field.error}
                        <p
                            id={field.errorId}
                            role="alert"
                            class="mt-1 {errorTextClass}"
                        >
                            {field.error}
                        </p>
                    {/if}
                </div>
            {:else}
                <label class="sr-only" for={field.id}>{field.label}</label>
                {@render field.input()}
            {/if}
        {/each}
        {@render datalist?.()}
        <div class="compact:self-end flex items-start gap-2">
            <Button type="submit" variant="primary" aria-label={addLabel}>
                追加
            </Button>
            {#if onDiscardAdd}
                <Button onclick={onDiscardAdd} variant="secondary">取消</Button>
            {/if}
        </div>
        {#if addAfter}
            <div class="col-span-full">
                {@render addAfter()}
            </div>
        {/if}
    </form>
{:else}
    <Dialog title={editTitle} onClose={onCloseEdit}>
        {#if editError}
            <p role="alert" class="mb-3 {errorTextClass}">{editError}</p>
        {/if}
        <DraftChoice
            draft={editDraft}
            describe={describeForm}
            focus={() => editForm?.querySelector("input")}
        />
        <form
            bind:this={editForm}
            data-draft
            class="@container"
            hidden={editDraft.conflict !== undefined}
            onsubmit={onSubmit}
        >
            <DraftRestore
                draft={editDraft}
                focus={() => editForm?.querySelector("input")}
                class="mb-3"
            />
            <div class={sideFieldsClass}>
                {#each fields as field (field.id)}
                    <div class={sideFieldClass}>
                        <label for={field.id} class={labelTextClass}>
                            {field.label}
                        </label>
                        <div class="min-w-0">
                            {@render field.input()}
                            {#if field.error}
                                <p
                                    id={field.errorId}
                                    role="alert"
                                    class="mt-1 {errorTextClass}"
                                >
                                    {field.error}
                                </p>
                            {/if}
                        </div>
                    </div>
                {/each}
            </div>
            {@render datalist?.()}
            {#if editAfter}
                {@render editAfter()}
            {/if}
            <DialogActions aside={editAside}>
                <CancelButton /><Button
                    type="submit"
                    variant="primary"
                    size="lg"
                >
                    保存
                </Button>
            </DialogActions>
        </form>
        {@render editDialogs?.()}
    </Dialog>
{/if}
