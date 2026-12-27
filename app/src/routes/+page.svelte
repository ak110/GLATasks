<script lang="ts">
    import { tick, untrack } from "svelte";
    import { emptyTextClass } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import { handleMainKeyboard } from "#lib/client/tasks/main-keyboard.svelte.ts";
    import { queryKeys } from "#lib/client/query-options.ts";
    import { trpc } from "#lib/client/trpc.ts";
    import { invalidateEventQueries } from "#lib/client/query-sync.ts";
    import { createLastValue } from "#lib/client/last-value.svelte.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import { createMainNavigation } from "#lib/client/tasks/main-navigation.svelte.ts";
    import { subscribeMainSync } from "#lib/client/tasks/main-sync.svelte.ts";
    import { createMainMutations } from "#lib/client/tasks/main-mutations.svelte.ts";
    import { createMainQueries } from "#lib/client/tasks/main-queries.svelte.ts";
    import { createMainState } from "#lib/client/tasks/main-state.svelte.ts";
    import { parseMainHash } from "#lib/client/tasks/main-url.ts";
    import { browser } from "$app/env";
    import { goto } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { navigating, page } from "$app/state";

    import { useQueryClient } from "@tanstack/svelte-query";
    import { reconcileVisibleQueryErrorToasts } from "#lib/client/query-client.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
    import { uploadAttachment } from "#lib/client/attachments/attachment-utils.ts";
    import type { TaskStatus } from "#lib/schemas.ts";
    import type {
        TaskAddSubmission,
        TaskEditSubmission,
    } from "#lib/client/tasks/task-form-types.ts";
    import type { TaskListItem } from "#lib/types.ts";
    import {
        isTempTaskId,
        sortByTaskOrder,
        filterByList,
        type ActiveTasksCache,
    } from "#lib/client/tasks/task-cache.ts";
    import { createLocalId, outbox } from "#lib/client/outbox/index.ts";
    import { taskBase } from "#lib/client/outbox/operations.ts";
    import { overlayTasks } from "#lib/client/outbox/overlay.ts";
    import { groupSearchResultsByList } from "#lib/client/search/search-grouping.ts";
    import { collectTagCandidates, compareTagName } from "#lib/tag-sort.ts";
    import Header from "#lib/components/layout/Header.svelte";
    import ListSidebar from "#lib/components/lists/ListSidebar.svelte";
    import TaskList from "#lib/components/tasks/TaskList.svelte";
    import TaskAddForm from "#lib/components/tasks/TaskAddForm.svelte";
    import TaskListHeader from "#lib/components/tasks/TaskListHeader.svelte";
    import TaskEditDialog from "#lib/components/tasks/TaskEditDialog.svelte";
    import MergeListDialog from "#lib/components/lists/MergeListDialog.svelte";
    import ScheduleDialog from "#lib/components/schedules/ScheduleDialog.svelte";
    import TaskPaging from "#lib/components/tasks/TaskPaging.svelte";
    import SearchResults from "#lib/components/search/SearchResults.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import PromptDialog from "#lib/components/dialogs/PromptDialog.svelte";

    const state = createMainState(
        browser ? parseMainHash(window.location.hash) : undefined,
    );
    const mobileView = $derived(
        state.hasHash ? ("tasks" as const) : ("lists" as const),
    );

    const queryClient = useQueryClient();

    $effect(() => {
        void shownView;
        void reconcileVisibleQueryErrorToasts();
    });

    $effect(() => {
        const q = state.searchQuery;
        const timer = setTimeout(() => (state.debouncedQuery = q), 300);
        return () => clearTimeout(timer);
    });

    const {
        listsQuery,
        tasksQuery,
        archivedTasksQuery,
        archiveTagCandidatesQuery,
        searchResultsQuery,
        resetActiveTasks,
    } = createMainQueries(queryClient, state);

    subscribeMainSync(queryClient, state, resetActiveTasks);

    const {
        createListMutation,
        createTaskMutation,
        updateTaskMutation,
        deleteListMutation,
        renameListMutation,
        archiveListMutation,
        unarchiveListMutation,
        clearListMutation,
        mergeListMutation,
        reorderTasksMutation,
        restoreTaskMutation,
        reorderArchivePageMutation,
    } = createMainMutations(queryClient, state, resetActiveTasks);

    const listsView = createLastValue(
        () => listsQuery.data,
        () => state.showType,
    );
    const listsData = $derived(listsView.current);
    const lists = $derived(listsData ?? []);
    const activeTasksView = createLastValue(() => tasksQuery.data);
    const activeTasksData = $derived(activeTasksView.current);
    const archivedTasksView = createLastValue(
        () => archivedTasksQuery.data,
        () => `${state.selectedListId}:${state.archivePage}`,
    );
    const archivedTasksData = $derived(archivedTasksView.current);
    const archivedPagingView = createLastValue(
        () => archivedTasksQuery.data,
        () => state.selectedListId,
    );
    const archivedPagingData = $derived(archivedPagingView.current);
    const searchResultsView = createLastValue(
        () => searchResultsQuery.data,
        () =>
            `${state.debouncedQuery}\0${state.showType}\0${state.selectedListId}\0${state.searchPage}`,
    );
    const searchResultsData = $derived(searchResultsView.current);
    const searchPagingView = createLastValue(
        () => searchResultsQuery.data,
        () =>
            `${state.debouncedQuery}\0${state.showType}\0${state.selectedListId}`,
    );
    const searchPagingData = $derived(searchPagingView.current);
    const taskOverlay = $derived(
        overlayTasks(
            activeTasksData?.tasks ?? [],
            outbox.entries,
            outbox.createdTasks,
        ),
    );
    const tasks = $derived.by((): TaskListItem[] => {
        if (state.showType === "archived") {
            const data = archivedTasksData;
            if (!data) return [];
            const archived = data.tasks.map((t) => ({
                _key: t.id,
                id: t.id,
                listId: state.selectedListId!,
                title: t.title,
                notes: t.notes,
                status: t.status,
                kind: t.kind,
                tags: t.tags,
                sortOrder: 0,
                updated: "",
                attachments: t.attachments,
            }));
            return overlayTasks(
                archived,
                outbox.entries.filter(
                    ({ operation }) => operation.kind === "task.update",
                ),
            ).rows;
        }
        if (!activeTasksData || state.selectedListId === null) return [];
        return sortByTaskOrder(
            filterByList(
                taskOverlay.rows,
                state.selectedListId,
                state.showType,
            ),
        );
    });
    const editDialogAttachments = $derived(
        tasks.find((t) => t.id === state.dialogs.editDialog.taskId)
            ?.attachments ?? [],
    );
    const listTagCandidates = $derived.by(() => {
        if (state.showType === "archived") {
            return [...(archiveTagCandidatesQuery.data ?? [])].sort(
                compareTagName,
            );
        }
        return collectTagCandidates(tasks);
    });
    const isLoading = $derived(
        (listsData === undefined && listsQuery.isLoading) ||
            (activeTasksData === undefined && tasksQuery.isLoading) ||
            (state.showType === "archived" &&
                archivedTasksData === undefined &&
                archivedTasksQuery.isLoading),
    );
    const selectedList = $derived(
        lists.find(({ id }) => id === state.selectedListId),
    );
    const isSearching = $derived(state.searchQuery.length > 0);
    const shownView = $derived(isSearching ? "tasks" : mobileView);
    let mainEl: HTMLElement | undefined;
    // pyfltr: allow-comment — スマートフォンではリストの一覧へ戻っても追加欄が隠れるだけなので、開き直した時に作り直し、書きかけの扱いをほかの欄とそろえる。
    $effect.pre(() => {
        if (shownView === "tasks" && mainEl?.offsetParent === null)
            untrack(() => state.taskPaneOpenings++);
    });
    // pyfltr: allow-comment — 通信できない間は取得が保留になり、読み込み中にも失敗にもならない。空の表示にすると、ないと誤解させる。
    function hasNoData(
        query: {
            data: unknown;
            isError: boolean;
            isPaused: boolean;
        },
        data: unknown = query.data,
    ) {
        return data === undefined && (query.isError || query.isPaused);
    }
    function listTitle(listId: number) {
        return lists.find(({ id }) => id === listId)?.title ?? "";
    }
    const listsFailed = $derived(hasNoData(listsQuery, listsData));
    const waitingForSearch = $derived(
        state.searchQuery !== state.debouncedQuery,
    );
    const displayedTasksQuery = $derived(
        state.showType === "archived" ? archivedTasksQuery : tasksQuery,
    );
    const displayedTasksData = $derived(
        state.showType === "archived" ? archivedTasksData : activeTasksData,
    );
    const missingArchive = $derived(
        state.showType === "all" &&
            activeTasksData?.archiveListId !== state.selectedListId,
    );
    const rangeFailed = $derived(
        missingArchive && (tasksQuery.isError || tasksQuery.isPaused),
    );
    const archivePageActions = $derived.by(() => {
        const data = archivedTasksData;
        if (
            state.showType !== "archived" ||
            !data ||
            state.selectedListId === null
        )
            return undefined;
        const listId = state.selectedListId;
        const disabled =
            archivedTasksQuery.isFetching ||
            restoreTaskMutation.isPending ||
            reorderArchivePageMutation.isPending;
        return {
            previous: data.page > 0,
            next: (data.page + 1) * data.pageSize < data.total,
            disabled,
            restore: (taskId: number) => {
                if (disabled) return;
                restoreTaskMutation.mutate({ listId, taskId });
            },
            move: (taskId: number, kind: "previous" | "next") => {
                if (disabled) return;
                reorderArchivePageMutation.mutate({
                    listId,
                    page: data.page,
                    change: { kind, taskId },
                });
            },
        };
    });
    const searchResults = $derived(
        waitingForSearch ? [] : (searchResultsData?.tasks ?? []),
    );
    const searchResultsByList = $derived.by(() => {
        return groupSearchResultsByList(searchResults, state.selectedListId);
    });

    const { selectList, backToLists, changeShowType } = createMainNavigation(
        queryClient,
        state,
        () => lists,
        () => listsQuery.isSuccess,
        (hash) =>
            goto(resolve(`/${hash as "" | `#${string}`}`), {
                shallow: true,
                state: page.state,
            }),
        () =>
            navigating.to !== null &&
            navigating.to.url.pathname !== window.location.pathname,
    );

    async function addList(title: string) {
        try {
            const result = await createListMutation.mutateAsync(title);
            selectList(result.listId);
        } catch {}
    }

    async function addTask(data: TaskAddSubmission): Promise<boolean> {
        if (!state.selectedListId) return false;
        const text = data.text.trimEnd();
        if (!text) return false;
        const listId = state.selectedListId;
        try {
            const { localId, directOnly } = await createLocalId();
            const result = await createTaskMutation.mutateAsync({
                localId,
                afterId: Math.max(
                    0,
                    ...(activeTasksData?.tasks ?? []).map(({ id }) => id),
                ),
                input: { listId, text, tags: data.tags, kind: data.kind },
                queueable: !directOnly && data.attachments.length === 0,
                draft: data.draft,
            });
            void uploadTaskAttachments(result.id, data.attachments);
            if (
                state.selectedListId === listId &&
                state.showType !== "archived"
            ) {
                state.taskList?.scrollToTop();
            }
            return true;
        } catch {
            return false;
        }
    }

    async function uploadTaskAttachments(taskId: number, files: File[]) {
        for (const file of files) {
            try {
                await uploadAttachment(taskId, file);
            } catch (error) {
                showErrorToast(describeFailedOperation(error));
            }
        }
        if (files.length > 0) handleAttachmentChange();
    }

    async function toggleTask(taskId: number, nextStatus: TaskStatus) {
        const task = tasks.find(({ id }) => id === taskId);
        if (!state.selectedListId || !task) return;
        const taskData =
            nextStatus === "completed"
                ? { status: "completed" as const }
                : { status: nextStatus, completed: null };
        try {
            await updateTaskMutation.mutateAsync({
                taskId,
                input: { listId: state.selectedListId, ...taskData },
                base: taskBase(task),
            });
        } catch {}
    }

    function handleAttachmentChange() {
        void invalidateEventQueries(queryClient, SSE_EVENTS.tasksUpdated);
    }

    function openEditDialog(task: TaskListItem) {
        const base = taskBase(task);
        state.dialogs.editDialog = {
            sessionId: state.dialogs.editDialog.sessionId + 1,
            open: true,
            listId: state.selectedListId!,
            taskId: task.id,
            base,
            text: base.text,
            moveTo: String(state.selectedListId!),
            completed: task.status === "completed",
            savedCompleted: task.status === "completed",
            tags: task.tags,
            kind: task.kind,
        };
    }

    async function submitTaskEdit(
        data: TaskEditSubmission,
        isCurrent: () => boolean,
    ) {
        const session = state.dialogs.editDialog;
        const { listId, taskId, savedCompleted: wasCompleted, base } = session;

        const statusChange: { status?: TaskStatus; completed?: null } =
            data.completed !== wasCompleted
                ? data.completed
                    ? { status: "completed" }
                    : { status: "active", completed: null }
                : {};

        try {
            const result = await updateTaskMutation.mutateAsync({
                taskId,
                moveToTitle: listTitle(Number(data.moveTo)),
                input: {
                    listId,
                    text: data.text,
                    moveTo: Number(data.moveTo),
                    keepOrder: !data.closeAfter,
                    tags: data.tags,
                    kind: data.kind,
                    ...statusChange,
                },
                base,
                draft: data.draft,
            });

            if (result.conflict) {
                if (state.dialogs.editDialog === session && isCurrent())
                    session.open = false;
                return true;
            }
            if (state.dialogs.editDialog === session && session.open) {
                session.listId = Number(data.moveTo);
                session.savedCompleted = data.completed;
                session.base = {
                    text: data.text,
                    status: statusChange.status ?? base.status,
                    tags: data.tags,
                    kind: data.kind,
                };
            }
            if (
                state.dialogs.editDialog === session &&
                session.open &&
                isCurrent()
            ) {
                session.completed = data.completed;
                session.text = data.text;
                session.moveTo = data.moveTo;
                session.tags = data.tags;
                session.kind = data.kind;
            }

            if (Number(data.moveTo) !== listId) {
                queryClient.invalidateQueries({ queryKey: queryKeys.lists });
            }
            return true;
        } catch {
            return false;
        }
    }

    function renameList(listId: number, currentTitle: string) {
        state.dialogs.renameListDialog = { open: true, listId, currentTitle };
    }

    async function submitRenameList(newTitle: string) {
        const session = state.dialogs.renameListDialog;
        const { listId, currentTitle } = session;
        if (newTitle !== currentTitle) {
            try {
                await renameListMutation.mutateAsync({
                    listId,
                    title: newTitle,
                });
            } catch {
                return;
            }
        }
        if (state.dialogs.renameListDialog === session) session.open = false;
    }

    function deleteList(listId: number) {
        state.dialogs.confirmDeleteListDialog = {
            open: true,
            listId,
            title: listTitle(listId),
        };
    }

    let listArea: HTMLElement;

    async function focusAfterListRemoval() {
        await tick();
        if (!listArea?.isConnected || document.activeElement !== document.body)
            return;
        const selected = listArea.querySelector<HTMLElement>(
            `[data-list-id="${state.selectedListId}"]`,
        );
        const target =
            selected ??
            listArea.querySelector<HTMLElement>(
                "[data-list-id], #add-list-title",
            );
        target?.focus();
        if (document.activeElement === document.body)
            mainEl?.querySelector<HTMLElement>("[data-back-to-lists]")?.focus();
    }

    async function removeList(listId: number, remove: () => Promise<unknown>) {
        const wasSelected = state.selectedListId === listId;
        try {
            await remove();
            // pyfltr: allow-comment — 一覧の取り直しが先に画面へ届くと、消えたリストの選択は既に外れている。
            if (wasSelected && [listId, null].includes(state.selectedListId)) {
                const first = lists[0];
                if (first) selectList(first.id);
                else state.selectedListId = null;
            }
            await focusAfterListRemoval();
        } catch {}
    }

    async function submitDeleteList() {
        const { listId } = state.dialogs.confirmDeleteListDialog;
        state.dialogs.confirmDeleteListDialog.open = false;
        await removeList(listId, () => deleteListMutation.mutateAsync(listId));
    }

    function archiveList(listId: number) {
        state.dialogs.confirmArchiveListDialog = {
            open: true,
            listId,
            title: listTitle(listId),
        };
    }

    async function submitArchiveList() {
        const { listId } = state.dialogs.confirmArchiveListDialog;
        state.dialogs.confirmArchiveListDialog.open = false;
        await removeList(listId, () => archiveListMutation.mutateAsync(listId));
    }

    async function unarchiveList(listId: number) {
        try {
            await unarchiveListMutation.mutateAsync(listId);
        } catch {}
    }

    function openMergeDialog(listId: number) {
        const list = lists.find((l) => l.id === listId);
        if (!list) return;
        const cache = queryClient.getQueryData<ActiveTasksCache>(
            queryKeys.activeTasks,
        );
        const count =
            cache?.tasks.filter((t) => t.listId === listId).length ?? 0;
        state.dialogs.openMergeDialog({
            sourceListId: listId,
            sourceTitle: list.title,
            taskCount: count,
        });
    }

    async function submitMerge(targetListId: number, isCurrent: () => boolean) {
        const submission = state.dialogs.beginMerge();
        if (!submission) return;
        let succeeded = false;
        try {
            await mergeListMutation.mutateAsync({
                sourceListId: submission.session.sourceListId,
                targetListId,
            });
            succeeded = isCurrent();
        } catch {
        } finally {
            if (state.dialogs.finishMerge(submission, succeeded)) {
                selectList(targetListId);
                await focusAfterListRemoval();
            }
        }
    }

    async function clearList(listId: number) {
        try {
            await clearListMutation.mutateAsync(listId);
        } catch {}
    }

    function handleReorderTasks(taskIds: number[]) {
        if (!state.selectedListId) return;
        const persistedTaskIds = taskIds.filter(
            (taskId) => !isTempTaskId(taskId),
        );
        if (state.showType === "archived") {
            if (
                archivedTasksQuery.isFetching ||
                reorderArchivePageMutation.isPending
            )
                return;
            reorderArchivePageMutation.mutate({
                listId: state.selectedListId,
                page: state.archivePage,
                change: { kind: "reorder", taskIds: persistedTaskIds },
            });
            return;
        }
        reorderTasksMutation.mutate({
            listId: state.selectedListId,
            taskIds: persistedTaskIds,
        });
    }

    async function handleTaskDropToList(taskId: number, targetListId: number) {
        const task = tasks.find(({ id }) => id === taskId);
        if (
            !state.selectedListId ||
            targetListId === state.selectedListId ||
            !task
        )
            return;
        state.dragOverListId = null;

        try {
            await updateTaskMutation.mutateAsync({
                taskId,
                moveToTitle: listTitle(targetListId),
                input: {
                    listId: state.selectedListId,
                    moveTo: targetListId,
                    keepOrder: false,
                },
                base: taskBase(task),
            });
        } catch {}
    }

    $effect(() => {
        const target = state.pendingResult;
        if (!target) return;
        if (
            isSearching ||
            !state.hasHash ||
            state.selectedListId !== target.listId ||
            state.showType !== target.showType ||
            state.archivePage !== target.page
        ) {
            state.pendingResult = undefined;
            return;
        }
        if (
            !state.taskList ||
            displayedTasksQuery.isLoading ||
            hasNoData(displayedTasksQuery, displayedTasksData) ||
            missingArchive ||
            displayedTasksQuery.isFetching
        )
            return;
        const row = mainEl?.querySelector<HTMLElement>(
            `[data-reorder-id="${target.taskId}"]`,
        );
        if (target.check === "pending") return;
        if (!row && !target.check) {
            target.check = "pending";
            if (target.showType === "archived") {
                void locateArchive(target.listId, target.taskId)
                    .then((page) => {
                        if (state.pendingResult !== target) return;
                        if (page === target.page)
                            return archivedTasksQuery.refetch();
                        state.archivePage = target.page = page;
                    })
                    .catch((error) =>
                        showErrorToast(describeFailedOperation(error)),
                    )
                    .finally(() => (target.check = "done"));
            } else
                void tasksQuery
                    .refetch()
                    .finally(() => (target.check = "done"));
            return;
        }
        state.pendingResult = undefined;
        if (
            document.activeElement === document.body ||
            document.activeElement?.matches("[data-retry-focus]") ||
            document.activeElement?.closest("[data-query-error-key]")
        )
            row?.querySelector<HTMLInputElement>(
                'input[type="checkbox"]',
            )?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "center" });
    });
    async function locateArchive(listId: number, taskId: number) {
        const { page } = await trpc.tasks.findArchivePage.query({
            listId,
            taskId,
        });
        await queryClient.invalidateQueries({
            queryKey: [...queryKeys.archivedTasks(listId), page],
            exact: true,
            refetchType: "none",
        });
        return page;
    }
    let searchResultNavigation = 0;
    async function goToSearchResult(listId: number, taskId?: number) {
        const navigation = ++searchResultNavigation;
        let page = 0;
        if (taskId !== undefined) {
            const { searchQuery, showType, selectedListId, searchPage } = state;
            if (listsQuery.data && !lists.some((list) => list.id === listId)) {
                const result = await listsQuery.refetch();
                if (!result.data?.some((list) => list.id === listId)) return;
            }
            if (showType === "archived") {
                try {
                    page = await locateArchive(listId, taskId);
                } catch (error) {
                    showErrorToast(describeFailedOperation(error));
                    return;
                }
            }
            if (
                navigation !== searchResultNavigation ||
                state.selectedListId !== selectedListId ||
                state.searchPage !== searchPage ||
                state.searchQuery !== searchQuery ||
                state.showType !== showType
            )
                return;
        }
        state.searchQuery = "";
        state.debouncedQuery = "";
        selectList(listId, taskId !== undefined);
        if (state.selectedListId === listId) {
            state.archivePage = page;
            state.pendingResult =
                taskId === undefined
                    ? undefined
                    : { taskId, listId, page, showType: state.showType };
        }
    }
</script>

<svelte:head>
    <title>タスク - GLATasks</title>
</svelte:head>

<svelte:window
    onkeydown={handleMainKeyboard}
    onresize={() => void reconcileVisibleQueryErrorToasts()}
/>

<Header
    page="tasks"
    showType={state.showType}
    {isLoading}
    onChangeShowType={changeShowType}
    searchQuery={state.searchQuery}
    onSearchChange={(q) => (state.searchQuery = q)}
/>

{#snippet listsFailure()}
    <QueryError
        message="リストを取得できませんでした。"
        queryKey={queryKeys.list(state.showType)}
        isFetching={listsQuery.isFetching}
        onRetry={() => listsQuery.refetch()}
        class="m-3"
    />
{/snippet}

<!-- eslint-disable-next-line glatasks/shared-ui -- リストとタスクを並べ、それぞれをスクロールさせるため、PageBodyの1列の本文にしない -->
<div
    bind:this={listArea}
    class="mx-auto flex min-h-0 w-full flex-1 xl:max-w-285"
>
    <ListSidebar
        {lists}
        selectedListId={state.selectedListId}
        {isLoading}
        mobileView={shownView}
        failure={listsFailed ? listsFailure : undefined}
        openMenuId={state.openMenuId}
        dragOverListId={state.dragOverListId}
        bind:addListTitle={state.addListTitle}
        onSelect={(id) => {
            searchResultNavigation++;
            state.pendingResult = undefined;
            selectList(id);
        }}
        onToggleMenu={(listId) => {
            state.openMenuId = state.openMenuId === listId ? null : listId;
        }}
        onRename={renameList}
        onArchive={archiveList}
        onUnarchive={unarchiveList}
        onMerge={openMergeDialog}
        onDelete={deleteList}
        onOpenSchedules={(listId) =>
            (state.dialogs.schedulesDialogListId = listId)}
        onAddList={addList}
    />

    <main
        bind:this={mainEl}
        tabindex="-1"
        data-retry-focus
        class="flex-1 flex-col sm:flex {isSearching ? 'bg-surface' : 'bg-page'}"
        class:flex={shownView === "tasks"}
        class:hidden={shownView !== "tasks"}
        class:min-h-0={!isSearching}
        class:overflow-hidden={!isSearching}
        class:overflow-y-auto={isSearching}
    >
        {#if selectedList && !isSearching}
            <TaskListHeader
                title={selectedList.title}
                onBack={backToLists}
                onClear={() => clearList(selectedList.id)}
            />
        {/if}
        {#if state.selectedListId !== null && (selectedList || listsData === undefined)}
            {#key `${state.selectedListId}:${state.taskPaneOpenings}`}
                <!-- pyfltr: allow-comment — 検索の間と、接続し直して一覧を取り直す間も残し、書いている途中の内容を保つ -->
                <div
                    class={selectedList && !isSearching ? "contents" : "hidden"}
                >
                    <TaskAddForm
                        listId={state.selectedListId}
                        bind:hasText={state.hasAddTaskText}
                        {listTagCandidates}
                        onSubmit={addTask}
                    />
                </div>
            {/key}
        {/if}
        {#if isSearching}
            {#if !waitingForSearch && searchPagingData}
                <TaskPaging
                    data={{ ...searchPagingData, page: state.searchPage }}
                    onPage={(page) => {
                        state.searchPage = page;
                        document.querySelector("main")?.scrollTo({ top: 0 });
                    }}
                />
            {/if}
            <SearchResults
                query={state.searchQuery}
                {searchResultsByList}
                queryErrorKey={[
                    ...queryKeys.searchResults(
                        state.debouncedQuery,
                        state.showType,
                    ),
                    state.selectedListId,
                    state.searchPage,
                ]}
                isFetching={searchResultsQuery.isFetching}
                isLoading={waitingForSearch ||
                    (searchResultsData === undefined &&
                        searchResultsQuery.isLoading)}
                error={!waitingForSearch &&
                hasNoData(searchResultsQuery, searchResultsData)
                    ? "検索結果を取得できませんでした。"
                    : undefined}
                onRetry={() => void searchResultsQuery.refetch()}
                onGoToResult={(listId, taskId) =>
                    void goToSearchResult(listId, taskId)}
            />
        {:else if selectedList}
            <TaskList
                bind:this={state.taskList}
                {tasks}
                queryErrorKey={state.showType === "archived"
                    ? [
                          ...queryKeys.archivedTasks(selectedList.id),
                          state.archivePage,
                      ]
                    : queryKeys.activeTasks}
                isFetching={displayedTasksQuery.isFetching}
                isLoading={(displayedTasksData === undefined &&
                    displayedTasksQuery.isLoading) ||
                    (missingArchive && !rangeFailed)}
                error={rangeFailed ||
                hasNoData(displayedTasksQuery, displayedTasksData)
                    ? "タスクを取得できませんでした。"
                    : undefined}
                onRetry={() => void displayedTasksQuery.refetch()}
                onToggle={toggleTask}
                onEdit={openEditDialog}
                onReorder={handleReorderTasks}
                {archivePageActions}
                onTaskDragOver={(listId) => (state.dragOverListId = listId)}
                onTaskDrop={handleTaskDropToList}
                updatedTaskIds={state.updatedTaskIds}
                unsentTaskIds={taskOverlay.unsentIds}
            />
            {#if state.showType === "archived" && archivedPagingData}
                <TaskPaging
                    data={{ ...archivedPagingData, page: state.archivePage }}
                    onPage={(page) => {
                        state.archivePage = page;
                        state.taskList?.scrollToTop();
                    }}
                />
            {/if}
        {:else if listsFailed}
            <div class="sm:hidden">{@render listsFailure()}</div>
        {:else if listsQuery.isSuccess}
            <div class="flex flex-1 items-center justify-center">
                <p class={emptyTextClass}>
                    サイドバーからリストを選択してください
                </p>
            </div>
        {/if}
    </main>
</div>

<TaskEditDialog
    {lists}
    open={state.dialogs.editDialog.open}
    sessionId={state.dialogs.editDialog.sessionId}
    text={state.dialogs.editDialog.text}
    moveTo={state.dialogs.editDialog.moveTo}
    completed={state.dialogs.editDialog.completed}
    tags={state.dialogs.editDialog.tags}
    kind={state.dialogs.editDialog.kind}
    {listTagCandidates}
    taskId={state.dialogs.editDialog.taskId}
    attachments={editDialogAttachments}
    onAttachmentChange={handleAttachmentChange}
    onSubmit={submitTaskEdit}
    onClose={() => (state.dialogs.editDialog.open = false)}
/>

<ScheduleDialog
    open={state.dialogs.schedulesDialogListId !== null}
    listId={state.dialogs.schedulesDialogListId}
    onClose={() => (state.dialogs.schedulesDialogListId = null)}
/>

{#if state.dialogs.mergeDialog.phase !== "closed"}
    {@const session = state.dialogs.mergeDialog.session}
    <MergeListDialog
        {session}
        open={true}
        sourceList={{ id: session.sourceListId, title: session.sourceTitle }}
        allLists={lists}
        taskCount={session.taskCount}
        submitting={state.dialogs.mergeDialog.phase === "submitting"}
        onSubmit={submitMerge}
        onClose={state.dialogs.closeMergeDialog}
    />
{/if}

<ConfirmDialog
    open={state.dialogs.confirmDeleteListDialog.open}
    title="リストの削除"
    message={`「${state.dialogs.confirmDeleteListDialog.title}」と全てのタスクを削除しますか？`}
    confirmLabel="削除"
    variant="danger"
    onConfirm={submitDeleteList}
    onCancel={() => (state.dialogs.confirmDeleteListDialog.open = false)}
/>

<ConfirmDialog
    open={state.dialogs.confirmArchiveListDialog.open}
    title="リストのアーカイブ"
    message={`「${state.dialogs.confirmArchiveListDialog.title}」をアーカイブしますか？`}
    confirmLabel="アーカイブ"
    onConfirm={submitArchiveList}
    onCancel={() => (state.dialogs.confirmArchiveListDialog.open = false)}
/>

<PromptDialog
    open={state.dialogs.renameListDialog.open}
    title="リスト名の変更"
    inputLabel="リスト名"
    defaultValue={state.dialogs.renameListDialog.currentTitle}
    submitLabel="保存"
    onSubmit={submitRenameList}
    onCancel={() => (state.dialogs.renameListDialog.open = false)}
/>
