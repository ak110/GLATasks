<script lang="ts">
    import { keepFocusVisible } from "#lib/actions/keep-focus-visible.ts";
    import { withTag } from "#lib/tag-palette.ts";
    import { untrack } from "svelte";
    import {
        choiceInputClass,
        choiceLabelClass,
        hintTextClass,
    } from "#lib/components/ui/styles.ts";
    import { isSubmitKey } from "#lib/client/ui/submit-key.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { createAttachmentInput } from "#lib/client/attachments/task-attachments.svelte.ts";

    import type { TaskAddSubmission } from "#lib/client/tasks/task-form-types.ts";
    import type { TagInfo } from "#lib/types.ts";
    import { FILE_DROP_HIGHLIGHT_CLASSES } from "#lib/client/attachments/attachment-utils.ts";
    import TagEditor from "./TagEditor.svelte";
    import AttachmentPicker from "./AttachmentPicker.svelte";
    import {
        createDraft,
        keepDraftFiles,
        keptDraftFiles,
        submitDraft,
    } from "#lib/client/ui/drafts.svelte.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";

    interface Props {
        hasText?: boolean;
        listId: number;
        listTagCandidates: TagInfo[];
        onSubmit: (data: TaskAddSubmission) => Promise<boolean>;
    }

    let {
        hasText = $bindable(false),
        listId,
        listTagCandidates,
        onSubmit,
    }: Props = $props();
    const draftKey = untrack(() => draftKeys.taskAdd(listId));
    let text = $state("");
    let tagInput = $state("");
    let missingFiles = $state<string[]>([]);
    let textareaEl = $state<HTMLTextAreaElement>();
    let formEl = $state<HTMLFormElement>();
    let formFocused = $state(false);
    let pointerDown = false;
    let leaving = false;
    let tags = $state<TagInfo[]>([]);
    let selectedAttachments = $state<File[]>([]);
    let isTodo = $state(false);
    const attachmentInput = createAttachmentInput(addAttachments);
    const body = $derived({
        text,
        tags: tags.map(({ name, color }) => ({ name, color })),
        tagInput,
        isTodo,
    });
    const input = $derived({
        text: body.text.trimEnd(),
        tags: withTag(body.tags, body.tagInput),
        kind: body.isTodo ? ("todo" as const) : ("normal" as const),
    });
    const bodyKey = $derived(JSON.stringify(input));
    let attempt = $state.raw<{ bodyKey: string; id: string }>();
    const requestId = $derived(
        attempt?.bodyKey === bodyKey ? attempt.id : undefined,
    );

    function remainingNames(names: string[], files: File[]) {
        const remaining = [...names];
        for (const file of files) {
            const index = remaining.indexOf(file.name);
            if (index >= 0) remaining.splice(index, 1);
        }
        return remaining;
    }

    const draft = createDraft({
        key: () => draftKey,
        read: () => ({
            ...body,
            ...(requestId && {
                text: input.text,
                tags: input.tags,
                tagInput: "",
                requestId,
            }),
            files: [
                ...selectedAttachments.map((file) => file.name),
                ...missingFiles,
            ],
        }),
        apply: (value) => {
            ({ text, tags, tagInput, isTodo } = value);
            attempt = value.requestId
                ? { bodyKey, id: value.requestId }
                : undefined;
            selectedAttachments = keptDraftFiles(draftKey).filter((file) =>
                value.files.includes(file.name),
            );
            missingFiles = remainingNames(value.files, selectedAttachments);
        },
        // pyfltr: allow-comment — 別タブの同じ書きかけは、追加の要求IDの有無だけが違うことがある。
        normalize: (value) => ({
            ...value,
            text: value.text.trimEnd(),
            tags: withTag(value.tags, value.tagInput),
            tagInput: "",
            requestId: undefined,
        }),
        // pyfltr: allow-comment — 追加が済んだIDを、同じ内容の次のタスクに使わない。
        onAdded: ({ requestId: added }) => {
            if (attempt?.id === added) attempt = undefined;
        },
        volatile: () => selectedAttachments.length > 0,
    });
    draft.open(
        { text: "", tags: [], tagInput: "", isTodo: false, files: [] },
        "add",
    );
    $effect(() => {
        if (!draft.offered) keepDraftFiles(draftKey, selectedAttachments);
    });
    $effect(() => {
        hasText = text.length > 0;
        return () => (hasText = false);
    });

    const expanded = $derived(formFocused || draft.dirty);

    function handleBlur(e: FocusEvent) {
        const form = (e.currentTarget as HTMLElement).closest("form");
        if (
            form &&
            e.relatedTarget instanceof Node &&
            form.contains(e.relatedTarget)
        ) {
            return;
        }
        leaving = true;
        if (!pointerDown) collapseAfterClick();
    }

    // pyfltr: allow-comment — 押している間に欄が縮むと、押した先の位置がずれてクリックが外れる。
    function collapseAfterClick() {
        setTimeout(() => {
            if (!leaving) return;
            leaving = false;
            if (!formEl?.contains(document.activeElement)) formFocused = false;
        });
    }

    function handlePointerEnd() {
        pointerDown = false;
        if (leaving) collapseAfterClick();
    }

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (!input.text || draft.sending) return;
        // pyfltr: allow-comment — 別タブで書きかけを戻して送った時も、同じ追加のIDを受け取る。
        if (!requestId) attempt = { bodyKey, id: crypto.randomUUID() };
        const submission = draft.submission();
        const ok = await submitDraft(submission, () =>
            onSubmit({
                ...input,
                attachments: selectedAttachments,
                missingFiles,
                requestId,
                draft: submission,
            }),
        );
        if (!ok) return;
        if (!draft.dirty) formFocused = false;
    }

    function handleKeydown(e: KeyboardEvent) {
        if (isSubmitKey(e)) {
            e.preventDefault();
            void handleSubmit(e);
        }
    }

    function addAttachments(files: File[]) {
        if (draft.sending) {
            showErrorToast(
                "追加中のタスクには、追加が終わってから編集画面で添付してください",
            );
            return;
        }
        selectedAttachments = [...selectedAttachments, ...files];
        missingFiles = remainingNames(missingFiles, files);
    }

    function removeAttachment(index: number) {
        selectedAttachments = selectedAttachments.filter((_, i) => i !== index);
    }
</script>

<svelte:window
    onpointerdowncapture={() => (pointerDown = true)}
    onpointerupcapture={handlePointerEnd}
    onpointercancelcapture={handlePointerEnd}
/>

<div
    {@attach keepFocusVisible}
    class="max-h-[max(4rem,100%-16rem)] shrink-0 scroll-py-3 overflow-y-auto px-3 pb-3 sm:[scrollbar-gutter:stable] sm:px-4 sm:pb-4 {attachmentInput.isDragOver
        ? FILE_DROP_HIGHLIGHT_CLASSES
        : ''}"
    data-testid="task-add-form"
    role="group"
    aria-label="タスク追加フォーム（ファイルドロップ対応）"
    ondragover={attachmentInput.ondragover}
    ondragleave={attachmentInput.ondragleave}
    ondrop={attachmentInput.ondrop}
>
    <DraftRestore {draft} focus={() => textareaEl} class="mb-2" />
    <!-- eslint-disable-next-line glatasks/shared-ui -- 入力欄と添付・TODOの指定を1つの枠で囲み、枠の余白を入力欄に持たせる -->
    <form
        bind:this={formEl}
        data-draft
        onsubmit={handleSubmit}
        class="rounded-block border-control bg-surface focus-within:border-primary flex flex-col gap-2 border"
        class:pb-3={expanded}
    >
        <div
            class="flex items-start gap-2"
            class:pr-2={expanded}
            class:pt-2={expanded}
        >
            <!-- eslint-disable-next-line glatasks/shared-ui -- 外側のformが入力欄の枠を持つ -->
            <textarea
                bind:value={text}
                bind:this={textareaEl}
                placeholder="タスクを追加... (Ctrl+Enter で送信)"
                rows={expanded ? 5 : 1}
                onfocus={() => (formFocused = true)}
                onblur={handleBlur}
                onkeydown={handleKeydown}
                onpaste={attachmentInput.onpaste}
                class="rounded-block placeholder:text-hint min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base focus:outline-none sm:px-4"
            ></textarea>
            {#if expanded}
                <Button
                    type="submit"
                    busy={draft.sending}
                    aria-label="タスクを追加"
                    onfocus={() => (formFocused = true)}
                    onblur={handleBlur}
                    variant="primary"
                >
                    追加
                </Button>
            {/if}
        </div>
        {#if expanded}
            <label
                class="mx-3 w-fit sm:mx-4 {choiceLabelClass}"
                onfocusin={() => (formFocused = true)}
                onfocusout={handleBlur}
            >
                <input
                    class={choiceInputClass}
                    type="checkbox"
                    bind:checked={isTodo}
                    data-testid="task-add-todo-checkbox"
                />
                TODO
            </label>
            <div
                class="px-3 sm:px-4"
                onfocusin={() => (formFocused = true)}
                onfocusout={handleBlur}
                role="group"
                aria-label="タグ"
            >
                <TagEditor
                    bind:tags
                    bind:input={tagInput}
                    candidates={listTagCandidates}
                />
            </div>
            <fieldset
                class="min-w-0 px-3 sm:px-4"
                disabled={draft.sending}
                onfocusin={() => (formFocused = true)}
                onfocusout={handleBlur}
            >
                {#if missingFiles.length > 0}
                    <p
                        id="draft-missing-files"
                        role="status"
                        class="mb-1 wrap-anywhere {hintTextClass}"
                        data-testid="draft-missing-files"
                    >
                        添付ファイルは残せないため、付け直してください（{missingFiles.join(
                            "、",
                        )}）。
                    </p>
                {/if}
                <AttachmentPicker
                    attachments={selectedAttachments}
                    onAdd={addAttachments}
                    onRemove={removeAttachment}
                    describedBy={missingFiles.length > 0
                        ? "draft-missing-files"
                        : undefined}
                />
            </fieldset>
        {/if}
    </form>
</div>
