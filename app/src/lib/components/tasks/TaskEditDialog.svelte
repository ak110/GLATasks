<script lang="ts">
    import {
        choiceInputClass,
        choiceLabelClass,
        fieldLabelClass,
        inputClass,
        rowCardClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import { isSubmitKey } from "#lib/client/ui/submit-key.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { createAttachmentInput } from "#lib/client/attachments/task-attachments.svelte.ts";
    import { createDraft, settleDraft } from "#lib/client/ui/drafts.svelte.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftNotice from "#lib/components/ui/DraftNotice.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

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
    import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";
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
            thumbnails.close();
            queueMicrotask(() => textareaEl?.focus());
        } else if (!open) draft.close();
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
            tags: localTags.map((tag) => ({ ...tag })),
            kind: localKind,
            closeAfter,
        };
        try {
            const success = await onSubmit(
                data,
                () =>
                    open &&
                    sessionId === request.sessionId &&
                    taskId === request.taskId &&
                    draft.submission().value === request.snapshot,
            );
            const unchanged = draft.submission().value === request.snapshot;
            if (success) settleDraft(submission);
            if (
                success &&
                closeAfter &&
                open &&
                sessionId === request.sessionId &&
                taskId === request.taskId &&
                unchanged
            ) {
                onClose();
            }
        } catch (error) {
            if (
                open &&
                sessionId === request.sessionId &&
                taskId === request.taskId
            )
                showErrorToast(extractErrorMessage(error));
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
                        showErrorToast(extractErrorMessage(error));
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
                showErrorToast(extractErrorMessage(error));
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
        <DraftNotice {draft} focus={() => textareaEl} class="mb-4" />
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
            <label class={fieldLabelClass} for="edit-text">内容</label>
            <textarea
                id="edit-text"
                rows={10}
                bind:value={localText}
                bind:this={textareaEl}
                onpaste={attachmentInput.onpaste}
                class="w-full max-sm:h-[clamp(5rem,calc(100dvh-36rem),16rem)] {inputClass}"
            ></textarea>
        </div>
        <div class="mb-4" role="group" aria-labelledby="edit-tags-label">
            <p id="edit-tags-label" class={fieldLabelClass}>タグ</p>
            <TagEditor
                bind:tags={localTags}
                bind:input={localTagInput}
                candidates={listTagCandidates}
            />
        </div>
        <div class="mb-4" role="group" aria-label="添付ファイル">
            <BusyIndicator
                busy={attachmentOperations > 0}
                label="添付ファイルを更新中"
            />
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
                                            class="h-12 w-12 rounded object-cover"
                                        />
                                    </button>
                                {:catch}
                                    <span
                                        class="shrink-0 text-sm text-gray-400"
                                        title={attachment.filename}
                                        aria-label={`${attachment.filename}の画像取得に失敗`}
                                    >
                                        ⚠️
                                    </span>
                                {/await}
                            {/if}
                            <span
                                class="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-200"
                                title={attachment.filename}
                            >
                                {attachment.filename}
                            </span>
                            <IconButton
                                onclick={() =>
                                    handleDeleteAttachment(attachment.id)}
                                tone="danger"
                                aria-label={`${attachment.filename}を削除`}
                                title="削除"
                            >
                                🗑️
                            </IconButton>
                        </li>
                    {/each}
                </ul>
            {/if}
            <AttachmentPicker onAdd={handleAddAttachments} />
        </div>
        <div class="mb-4">
            <label class={fieldLabelClass} for="edit-move-to">リスト</label>
            <select
                id="edit-move-to"
                bind:value={localMoveTo}
                class="w-full {inputClass}"
            >
                {#each lists as l (l.id)}
                    <option value={String(l.id)}>{l.title}</option>
                {/each}
            </select>
        </div>
        <DialogActions>
            <BusyIndicator busy={!!saving} label="保存中" />
            <CancelButton />
            <Button
                onclick={() => handleSubmit(false)}
                disabled={!!saving}
                variant="secondary"
                size="lg"
                data-testid="task-edit-save-btn"
                title="Ctrl+S"
            >
                保存
            </Button>
            <Button
                onclick={() => handleSubmit(true)}
                disabled={!!saving}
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

{#if thumbnails.lightboxImageUrl}
    <ImageLightbox
        imageUrl={thumbnails.lightboxImageUrl}
        onClose={() => thumbnails.close()}
    />
{/if}
