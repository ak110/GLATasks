<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        chipClass,
        choiceInputClass,
        menuFrameClass,
        menuItemClass,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import { clampDetector } from "#lib/actions/clamp.ts";
    import { taskTextColor } from "#lib/task-colors.ts";
    import UnsentIcon from "#lib/components/ui/UnsentIcon.svelte";
    import NotesExpandButton from "./NotesExpandButton.svelte";

    import type { TaskStatus } from "#lib/schemas.ts";
    import type { TaskListItem } from "#lib/types.ts";
    import { nextTaskStatus } from "#lib/task-status.ts";
    import { linkify } from "#lib/client/search/linkify.ts";
    import { getTagColorClass } from "#lib/tag-palette.ts";
    import { downloadAttachment } from "#lib/client/attachments/attachment-download.ts";
    import { isImageAttachment } from "#lib/client/attachments/attachment-utils.ts";
    import { createTaskThumbnails } from "#lib/client/attachments/task-attachments.svelte.ts";
    import ImageLightbox from "#lib/components/dialogs/ImageLightbox.svelte";
    import {
        COPY_FAILED_MESSAGE,
        copyToClipboard,
    } from "#lib/client/ui/clipboard.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";

    interface Props {
        task: TaskListItem;
        onToggle: (taskId: number, nextStatus: TaskStatus) => void;
        onEdit: (task: TaskListItem) => void;
        isDragging?: boolean;
        isRemoteUpdated?: boolean;
        isTempTask?: boolean;
        isUnsent?: boolean;
        hasActionsBelow?: boolean;
        dropIndicator?: "before" | "after" | null;
        onDragStart?: (taskId: number, e: PointerEvent) => void;
    }

    let {
        task,
        onToggle,
        onEdit,
        isDragging = false,
        isRemoteUpdated = false,
        isTempTask = false,
        isUnsent = false,
        hasActionsBelow = false,
        dropIndicator = null,
        onDragStart,
    }: Props = $props();

    const isLocked = $derived(isTempTask && !isUnsent);
    const rowId = $props.id();
    const todoId = `${rowId}-todo`;
    const unsentId = `${rowId}-unsent`;
    const describedBy = $derived(
        [task.kind === "todo" && todoId, isUnsent && unsentId]
            .filter(Boolean)
            .join(" ") || undefined,
    );
    let copyMessage = $state("");
    let copyMenuOpen = $state(false);
    let notesExpanded = $state(false);
    let notesClamped = $state(false);
    const isCompleted = $derived(task.status === "completed");
    const isRunning = $derived(task.status === "running");
    const titleColorClass = $derived(taskTextColor(task.status));
    const taskName = $derived(
        [task.title, ...task.notes.split("\n")]
            .map((line) => line.trim())
            .find((line) => line !== "") ?? "空のタスク",
    );
    const notesColorClass = $derived(taskTextColor(task.status, true));

    async function copyText(value: string) {
        const copied = await copyToClipboard(value);
        copyMenuOpen = false;
        if (!copied) {
            showErrorToast(COPY_FAILED_MESSAGE);
            return;
        }
        copyMessage = "コピーしました";
        setTimeout(() => (copyMessage = ""), 2000);
    }

    function copyAll() {
        copyText(task.notes ? `${task.title}\n\n${task.notes}` : task.title);
    }
    function copyTitle() {
        copyText(task.title);
    }
    function copyNotes() {
        copyText(task.notes);
    }

    function handleToggle(event: Event) {
        const nextStatus = nextTaskStatus(task.status);
        const checkbox = event.currentTarget as HTMLInputElement;
        checkbox.checked = nextStatus === "completed";
        checkbox.indeterminate = nextStatus === "running";
        onToggle(task.id, nextStatus);
    }

    async function handleDownloadClick(attachmentId: number) {
        try {
            await downloadAttachment(attachmentId);
        } catch (error) {
            showErrorToast(describeFailedOperation(error));
        }
    }

    const thumbnails = createTaskThumbnails(() =>
        task.attachments.map((attachment) => attachment.id),
    );
</script>

<div
    class="border-line hover:bg-hover relative flex items-start gap-3 px-3 pt-3 sm:px-4 {hasActionsBelow
        ? 'rounded-[inherit]'
        : 'first:rounded-t-block last:rounded-b-block border-b pb-3 last:border-b-0'}"
    class:opacity-50={isDragging}
    data-status={task.status}
    data-testid="task-item"
    data-reorder-id={isTempTask ? undefined : task.id}
    role={hasActionsBelow ? undefined : "listitem"}
>
    {#if dropIndicator}
        <div
            class="bg-primary pointer-events-none absolute inset-x-0 h-0.5 {dropIndicator ===
            'before'
                ? '-top-px'
                : '-bottom-px'}"
        ></div>
    {/if}
    <input
        class="mt-1 {choiceInputClass}"
        type="checkbox"
        aria-label={taskName}
        aria-describedby={describedBy}
        checked={isCompleted}
        indeterminate={isRunning}
        onclick={isLocked ? (event) => event.preventDefault() : undefined}
        onchange={isLocked ? undefined : handleToggle}
        disabled={isLocked}
    />
    <div
        class="min-h-12 min-w-0 flex-1 wrap-break-word break-all"
        class:line-through={isCompleted}
        data-testid="task-text"
    >
        {#if task.kind === "todo"}
            <span
                class="mb-0.5 {chipClass} bg-danger-quiet text-danger"
                data-testid="task-kind-todo"
                id={todoId}
            >
                TODO
            </span>
        {/if}
        {#if task.title}
            <p class="leading-tight font-medium {titleColorClass}">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                {@html linkify(task.title)}
            </p>
        {/if}
        {#if task.notes}
            <p
                use:clampDetector={(clamped) => (notesClamped = clamped)}
                class="mt-0.5 whitespace-pre-wrap {notesColorClass}"
                class:line-clamp-5={!notesExpanded}
            >
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- linkify()が自前でHTMLエスケープ済み -->
                {@html linkify(task.notes)}
            </p>
        {/if}
        {#if !task.title && !task.notes}
            <p class="text-hint leading-tight">（空のタスク）</p>
        {/if}
        {#if task.attachments.length > 0 || task.tags.length > 0}
            <div class="mt-1 flex flex-wrap items-center gap-1">
                {#each task.attachments as attachment (attachment.id)}
                    {#if isImageAttachment(attachment.mimeType)}
                        {#await thumbnails.ensure(attachment.id) then imageUrl}
                            <button
                                type="button"
                                onclick={() => thumbnails.open(attachment.id)}
                                class="rounded-control shrink-0 cursor-pointer p-0.5"
                                data-testid="task-attachment-thumbnail"
                                title={attachment.filename}
                                aria-label={`${attachment.filename}を拡大表示`}
                            >
                                <img
                                    src={imageUrl}
                                    alt={attachment.filename}
                                    class="rounded-chip h-8 w-8 object-cover"
                                />
                            </button>
                        {:catch}
                            <span
                                class="text-hint text-sm"
                                title={attachment.filename}
                                aria-label={`${attachment.filename}の画像取得に失敗`}
                            >
                                <Icon name="warning" />
                            </span>
                        {/await}
                    {:else}
                        <IconButton
                            onclick={() => handleDownloadClick(attachment.id)}
                            data-testid="task-attachment-icon"
                            title={attachment.filename}
                            aria-label={`${attachment.filename}をダウンロード`}
                        >
                            <Icon name="attachment" />
                        </IconButton>
                    {/if}
                {/each}
                {#if task.tags.length > 0}
                    <div class="flex flex-wrap gap-1" data-testid="task-tags">
                        {#each task.tags as tag (tag.name)}
                            <span
                                class="{chipClass} {getTagColorClass(
                                    tag.color,
                                )}"
                            >
                                {tag.name}
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>
        {/if}
    </div>
    <div class="flex shrink-0 flex-col gap-1">
        <IconButton
            onclick={isLocked ? undefined : () => onEdit(task)}
            data-testid="task-edit-btn"
            aria-label={`タスクを編集: ${taskName}`}
            aria-describedby={describedBy}
            disabled={isLocked}
            title="編集"
        >
            <Icon name="edit" />
        </IconButton>
        <div
            class="relative"
            use:menuBehavior={{
                open: copyMenuOpen,
                onClose: () => (copyMenuOpen = false),
            }}
        >
            <IconButton
                onclick={() => (copyMenuOpen = !copyMenuOpen)}
                data-testid="task-copy-btn"
                aria-label={`タスクをコピー: ${taskName}`}
                aria-describedby={describedBy}
                title="コピー"
            >
                <Icon name="copy" />
            </IconButton>
            {#if copyMenuOpen}
                <div
                    class={menuFrameClass}
                    data-menu-frame
                    role="menu"
                    data-testid="task-copy-menu"
                >
                    <button
                        class={menuItemClass}
                        onclick={copyAll}
                        disabled={!task.title && !task.notes}
                        data-testid="task-copy-all"
                        role="menuitem"
                    >
                        全体をコピー
                    </button>
                    <button
                        class={menuItemClass}
                        onclick={copyTitle}
                        disabled={!task.title}
                        data-testid="task-copy-title"
                        role="menuitem"
                    >
                        タイトルのみ
                    </button>
                    <button
                        class={menuItemClass}
                        onclick={copyNotes}
                        disabled={!task.notes}
                        data-testid="task-copy-notes"
                        role="menuitem"
                    >
                        内容のみ
                    </button>
                </div>
            {/if}
        </div>
        {#if notesClamped || notesExpanded}
            <NotesExpandButton
                expanded={notesExpanded}
                onclick={() => (notesExpanded = !notesExpanded)}
            />
        {/if}
    </div>
    {#if onDragStart || isUnsent || isRemoteUpdated}
        <div class="flex flex-col items-center gap-1">
            {#if onDragStart}
                <span
                    class="text-hint -mx-1 mt-1 touch-none select-none"
                    class:cursor-grab={!isTempTask}
                    class:cursor-grabbing={!isTempTask && isDragging}
                    class:cursor-not-allowed={isTempTask}
                    role="button"
                    tabindex="-1"
                    aria-label="ドラッグして並び替え"
                    data-testid="task-drag-handle"
                    aria-disabled={isTempTask ? "true" : undefined}
                    title="ドラッグして並び替え"
                    onpointerdown={isTempTask
                        ? undefined
                        : (e) => onDragStart(task.id, e)}
                >
                    <Icon name="drag" />
                </span>
            {/if}
            {#if isUnsent}
                <span id={unsentId} class="-mx-1 flex"><UnsentIcon /></span>
            {/if}
            {#if isRemoteUpdated}
                <span
                    class="bg-primary inline-block size-2 rounded-full"
                    title="他の端末で更新されました"
                ></span>
            {/if}
        </div>
    {/if}
    {#if copyMessage}
        <div
            class="rounded-control bg-body text-surface shadow-overlay absolute top-1 right-2 px-2 py-1 text-sm"
        >
            {copyMessage}
        </div>
    {/if}
</div>

{#if thumbnails.lightboxImageUrl}
    <ImageLightbox
        imageUrl={thumbnails.lightboxImageUrl}
        onClose={() => thumbnails.close()}
    />
{/if}
