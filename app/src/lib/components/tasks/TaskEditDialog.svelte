<script lang="ts">
    import { withTag } from "#lib/tag-palette.ts";
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        choiceInputClass,
        choiceLabelClass,
        inputClass,
        rowCardClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import { isSubmitKey } from "#lib/client/ui/submit-key.ts";
    import { focusIfLost } from "#lib/client/ui/restore-focus.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { createAttachmentInput } from "#lib/client/attachments/task-attachments.svelte.ts";
    import { createDraft, submitDraft } from "#lib/client/ui/drafts.svelte.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";

    import type { AttachmentMeta, TagInfo } from "#lib/types.ts";
    import type { TaskEditSubmission } from "#lib/client/tasks/task-form-types.ts";
    import {
        trpc,
        type RouterInputs,
        type RouterOutputs,
    } from "#lib/client/trpc.ts";
    import { taskText } from "#lib/client/outbox/operations.ts";
    import { splitNotes, splitTitle } from "#lib/text-split.ts";
    import { outbox } from "#lib/client/outbox/index.ts";
    import { isTempTaskId } from "#lib/client/tasks/task-cache.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
    import { trackPendingWrite } from "#lib/client/ui/pending-writes.ts";
    import {
        uploadAttachment,
        FILE_DROP_HIGHLIGHT_CLASSES,
        isImageAttachment,
    } from "#lib/client/attachments/attachment-utils.ts";
    import { createTaskThumbnails } from "#lib/client/attachments/task-attachments.svelte.ts";
    import ImageLightbox from "#lib/components/dialogs/ImageLightbox.svelte";
    import TagEditor from "./TagEditor.svelte";
    import AttachmentPicker from "./AttachmentPicker.svelte";
    import PendingAttachments from "./PendingAttachments.svelte";

    interface Props {
        open: boolean;
        text: string;
        moveTo: string;
        completed: boolean;
        tags: TagInfo[];
        kind: TaskEditSubmission["kind"];
        listTagCandidates: TagInfo[];
        lists: Pick<RouterOutputs["lists"]["list"][number], "id" | "title">[];
        taskId: number;
        sessionId: number;
        attachments: AttachmentMeta[];
        onAttachmentChange: () => void;
        onSubmit: (
            data: TaskEditSubmission,
            isCurrent: () => boolean,
        ) => Promise<boolean> | void;
        onClose: () => void;
    }

    let {
        open,
        text,
        moveTo,
        completed,
        tags,
        kind,
        listTagCandidates,
        lists,
        taskId,
        sessionId,
        attachments,
        onAttachmentChange,
        onSubmit,
        onClose,
    }: Props = $props();

    let localText = $state("");
    let localMoveTo = $state("");
    let localCompleted = $state(false);
    let localTags = $state<TagInfo[]>([]);
    let localTagInput = $state("");
    let localKind = $state<TaskEditSubmission["kind"]>("normal");
    let textareaEl = $state<HTMLTextAreaElement | null>(null);
    let saving = $state<{
        sessionId: number;
        taskId: number;
        snapshot: string;
        closeAfter: boolean;
    }>();
    let attachmentOperations = $state(0);
    let deleteTarget = $state<AttachmentMeta>();
    let deletedId = $state<AttachmentMeta["id"]>();
    let pickerEl = $state<HTMLDivElement>();
    // pyfltr: allow-comment — 削除した行が消えるとフォーカスがダイアログの外へ移り、保存のキー操作が届かなくなる。
    $effect(() => {
        if (
            deletedId === undefined ||
            localAttachments.some(({ id }) => id === deletedId)
        )
            return;
        deletedId = undefined;
        focusIfLost(() => pickerEl?.querySelector("input"));
    });
    const attachmentInput = createAttachmentInput(handleAddAttachments);

    const draft = createDraft({
        key: () => draftKeys.taskEdit(taskId),
        read: () => ({
            text: localText,
            tags: localTags.map(({ name, color }) => ({ name, color })),
            tagInput: localTagInput,
            kind: localKind,
            completed: localCompleted,
            moveTo: localMoveTo,
        }),
        apply: (value) => {
            localText = value.text;
            localTags = value.tags;
            localTagInput = value.tagInput;
            localKind = value.kind;
            localCompleted = value.completed;
            localMoveTo = lists.some(({ id }) => String(id) === value.moveTo)
                ? value.moveTo
                : moveTo;
        },
        normalize: (value) => ({
            ...value,
            text: taskText({
                title: splitTitle(value.text),
                notes: splitNotes(value.text),
            }),
            tags: withTag(value.tags, value.tagInput),
            tagInput: "",
        }),
    });
    type EditValue = Parameters<typeof draft.open>[0];

    function describeEdit(value: EditValue): string {
        const list = lists.find(({ id }) => String(id) === value.moveTo);
        const marks = [
            value.completed ? "完了" : "未完了",
            ...(value.kind === "todo" ? ["TODO"] : []),
        ];
        return [
            value.text,
            "",
            `状態: ${marks.join("、")}`,
            `タグ: ${value.tags.map((tag) => tag.name).join("、") || "なし"}`,
            `リスト: ${list?.title ?? "なし"}`,
        ].join("\n");
    }

    let localAttachments = $state<AttachmentMeta[]>([]);
    $effect(() => {
        if (!open) return;
        localAttachments = attachments;
    });

    let prevOpen = false;
    let prevSessionId: number | undefined;
    let prevTaskId: number | undefined;
    $effect(() => {
        if (
            open &&
            (!prevOpen || prevSessionId !== sessionId || prevTaskId !== taskId)
        ) {
            draft.open(
                {
                    text,
                    tags: [...tags],
                    tagInput: "",
                    kind,
                    completed,
                    moveTo,
                },
                "edit",
            );
            saving = undefined;
            attachmentOperations = 0;
            deleteTarget = undefined;
            thumbnails.close();
            queueMicrotask(() => textareaEl?.focus());
        } else if (!open) {
            draft.close();
            deleteTarget = undefined;
        }
        prevOpen = open;
        prevSessionId = sessionId;
        prevTaskId = taskId;
    });

    async function handleSubmit(closeAfter: boolean) {
        if (saving || !open || draft.conflict) return;
        const submission = draft.submission();
        const request = {
            sessionId,
            taskId,
            snapshot: submission.value,
            closeAfter,
        };
        saving = request;
        const data: TaskEditSubmission = {
            text: localText,
            moveTo: localMoveTo,
            completed: localCompleted,
            tags: withTag(localTags, localTagInput).map((tag) => ({ ...tag })),
            kind: localKind,
            closeAfter,
            draft: submission,
        };
        try {
            let unchanged = false;
            const isCurrent = () =>
                open &&
                sessionId === request.sessionId &&
                taskId === request.taskId &&
                draft.submission().value === request.snapshot;
            const success = await submitDraft(submission, async () => {
                const saved = (await onSubmit(data, isCurrent)) === true;
                unchanged = isCurrent();
                return saved;
            });
            if (success && unchanged && isCurrent()) {
                if (closeAfter) onClose();
                else if (localTagInput)
                    draft.open(
                        {
                            text: localText,
                            tags: data.tags,
                            tagInput: "",
                            kind: localKind,
                            completed: localCompleted,
                            moveTo: localMoveTo,
                        },
                        "edit",
                    );
            }
        } catch (error) {
            if (
                open &&
                sessionId === request.sessionId &&
                taskId === request.taskId
            )
                showErrorToast(describeFailedOperation(error));
        } finally {
            if (
                saving?.sessionId === request.sessionId &&
                saving.taskId === request.taskId &&
                saving.snapshot === request.snapshot
            )
                saving = undefined;
        }
    }

    async function uploadFiles(files: FileList | File[]) {
        const targetTaskId = outbox.resolveId(taskId);
        if (isTempTaskId(targetTaskId)) {
            showErrorToast(
                "まだ送信していないタスクには添付できません。通信が戻って送信が終わってから添付してください",
            );
            return;
        }
        const openTaskId = taskId;
        const targetSessionId = sessionId;
        const attachmentChange = onAttachmentChange;
        attachmentOperations += 1;
        try {
            for (const file of Array.from(files)) {
                try {
                    await uploadAttachment(targetTaskId, file);
                    if (
                        open &&
                        sessionId === targetSessionId &&
                        taskId === openTaskId
                    )
                        attachmentChange();
                } catch (error) {
                    if (
                        open &&
                        sessionId === targetSessionId &&
                        taskId === openTaskId
                    )
                        showErrorToast(describeFailedOperation(error));
                }
            }
        } finally {
            if (sessionId === targetSessionId && taskId === openTaskId)
                attachmentOperations -= 1;
        }
    }

    function handleAddAttachments(files: File[]) {
        void uploadFiles(files);
    }

    function confirmDeleteAttachment() {
        const target = deleteTarget;
        deleteTarget = undefined;
        if (!target) return;
        deletedId = target.id;
        void handleDeleteAttachment(target.id);
    }

    async function handleDeleteAttachment(
        attachmentId: RouterInputs["attachments"]["delete"]["attachmentId"],
    ) {
        const targetTaskId = taskId;
        const targetSessionId = sessionId;
        const attachmentChange = onAttachmentChange;
        attachmentOperations += 1;
        try {
            await trackPendingWrite(() =>
                trpc.attachments.delete.mutate({ attachmentId }),
            );
            if (
                open &&
                sessionId === targetSessionId &&
                taskId === targetTaskId
            )
                attachmentChange();
        } catch (error) {
            if (
                open &&
                sessionId === targetSessionId &&
                taskId === targetTaskId
            )
                showErrorToast(describeFailedOperation(error));
        } finally {
            if (sessionId === targetSessionId && taskId === targetTaskId)
                attachmentOperations -= 1;
        }
    }

    const thumbnails = createTaskThumbnails(() =>
        localAttachments.map((attachment) => attachment.id),
    );

    function handleDialogKeydown(e: KeyboardEvent) {
        if ((e.ctrlKey || e.metaKey) && e.key === "s") {
            e.preventDefault();
            void handleSubmit(false);
        } else if (isSubmitKey(e)) {
            e.preventDefault();
            void handleSubmit(true);
        }
    }
</script>

<Dialog
    {open}
    title="タスクの編集"
    widthClass="max-w-4xl"
    {onClose}
    initialFocus={() => textareaEl}
    onkeydown={handleDialogKeydown}
>
    <DraftChoice {draft} describe={describeEdit} focus={() => textareaEl} />
    <div
        hidden={draft.conflict !== undefined}
        data-draft
        role="group"
        aria-label="タスク編集フォーム（ファイルドロップ対応）"
        class={attachmentInput.isDragOver
            ? FILE_DROP_HIGHLIGHT_CLASSES
            : undefined}
        ondragover={attachmentInput.ondragover}
        ondragleave={attachmentInput.ondragleave}
        ondrop={attachmentInput.ondrop}
    >
        <DraftRestore {draft} focus={() => textareaEl} class="mb-4" />
        <div class="mb-4 flex items-center gap-4">
            <label class={choiceLabelClass}>
                <input
                    class={choiceInputClass}
                    type="checkbox"
                    bind:checked={localCompleted}
                />
                完了
            </label>
            <label class={choiceLabelClass}>
                <input
                    class={choiceInputClass}
                    type="checkbox"
                    checked={localKind === "todo"}
                    onchange={(e) =>
                        (localKind = e.currentTarget.checked
                            ? "todo"
                            : "normal")}
                    data-testid="task-edit-todo-checkbox"
                />
                TODO
            </label>
        </div>
        <div class="mb-4">
            <textarea
                id="edit-text"
                rows={10}
                bind:value={localText}
                bind:this={textareaEl}
                onpaste={attachmentInput.onpaste}
                aria-label="内容"
                class="block w-full {inputClass}"></textarea>
        </div>
        <div class="mb-4" role="group" aria-label="タグ">
            <TagEditor
                bind:tags={localTags}
                bind:input={localTagInput}
                candidates={listTagCandidates}
            />
        </div>
        <div class="relative mb-4" role="group" aria-label="添付ファイル">
            <div class="absolute -top-4 right-0 flex">
                <BusyIndicator
                    busy={attachmentOperations > 0}
                    label="添付ファイルを更新中"
                />
            </div>
            {#if localAttachments.length > 0}
                <ul class="mb-2 flex flex-col gap-1">
                    {#each localAttachments as attachment (attachment.id)}
                        <li
                            class="flex items-center justify-between gap-2 {rowCardClass}"
                        >
                            {#if isImageAttachment(attachment.mimeType)}
                                {#await thumbnails.ensure(attachment.id) then imageUrl}
                                    <button
                                        type="button"
                                        onclick={() =>
                                            thumbnails.open(attachment.id)}
                                        class="shrink-0 cursor-pointer"
                                        data-testid="task-attachment-thumbnail"
                                        title={attachment.filename}
                                        aria-label={`${attachment.filename}を拡大表示`}
                                    >
                                        <img
                                            src={imageUrl}
                                            alt={attachment.filename}
                                            class="rounded-control h-12 w-12 object-cover"
                                        />
                                    </button>
                                {:catch}
                                    <span
                                        class="text-hint shrink-0 text-sm"
                                        title={attachment.filename}
                                        aria-label={`${attachment.filename}の画像取得に失敗`}
                                    >
                                        <Icon name="warning" />
                                    </span>
                                {/await}
                            {/if}
                            <span
                                class="text-body min-w-0 flex-1 truncate"
                                title={attachment.filename}
                            >
                                {attachment.filename}
                            </span>
                            <IconButton
                                onclick={() => (deleteTarget = attachment)}
                                tone="danger"
                                aria-label={`${attachment.filename}を削除`}
                                title="削除"
                            >
                                <Icon name="delete" />
                            </IconButton>
                        </li>
                    {/each}
                </ul>
            {/if}
            <div bind:this={pickerEl}>
                <PendingAttachments
                    taskId={outbox.resolveId(taskId)}
                    {attachments}
                >
                    {#snippet picker(describedBy)}
                        <AttachmentPicker
                            onAdd={handleAddAttachments}
                            {describedBy}
                        />
                    {/snippet}
                </PendingAttachments>
            </div>
        </div>
        <div class="mb-4">
            <select
                id="edit-move-to"
                bind:value={localMoveTo}
                aria-label="リスト"
                class="w-full {inputClass}"
            >
                {#each lists as l (l.id)}
                    <option value={String(l.id)}>{l.title}</option>
                {/each}
            </select>
        </div>
        <DialogActions busy={!!saving}>
            <CancelButton />
            <Button
                onclick={() => handleSubmit(false)}
                busy={!!saving}
                variant="secondary"
                size="lg"
                data-testid="task-edit-save-btn"
                title="Ctrl+S"
            >
                保存
            </Button>
            <Button
                onclick={() => handleSubmit(true)}
                busy={!!saving}
                variant="primary"
                size="lg"
                data-testid="task-edit-save-close-btn"
                title="Ctrl+Enter"
            >
                保存して閉じる
            </Button>
        </DialogActions>
    </div>
</Dialog>

<ConfirmDialog
    open={deleteTarget !== undefined}
    title="添付ファイルの削除"
    message={`「${deleteTarget?.filename}」を削除しますか？`}
    confirmLabel="削除"
    variant="danger"
    onConfirm={confirmDeleteAttachment}
    onCancel={() => (deleteTarget = undefined)}
/>

{#if thumbnails.lightboxImageUrl}
    <ImageLightbox
        imageUrl={thumbnails.lightboxImageUrl}
        onClose={() => thumbnails.close()}
    />
{/if}
