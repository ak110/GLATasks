<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { queryKeys } from "#lib/client/query-options.ts";
    import { schedulesOptions } from "#lib/client/query-options.ts";
    import { reconcileVisibleQueryErrorToasts } from "#lib/client/query-client.ts";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";

    import {
        createQuery,
        createMutation,
        useQueryClient,
    } from "@tanstack/svelte-query";
    import { trpc, type RouterInputs } from "#lib/client/trpc.ts";
    import type { TagInfo, ScheduleInfo } from "#lib/types.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";
    import TagEditor from "#lib/components/tasks/TagEditor.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import RecurrenceEditor from "./RecurrenceEditor.svelte";
    import ScheduleList from "./ScheduleList.svelte";

    interface Props {
        open: boolean;
        listId: number | null;
        onClose: () => void;
    }

    let { open, listId, onClose }: Props = $props();

    const queryClient = useQueryClient();

    const schedulesQuery = createQuery(() => schedulesOptions(listId));

    const schedules = $derived(schedulesQuery.data ?? []);

    let formTarget = $state<ScheduleInfo | "new" | null>(null);
    $effect(() => {
        void formTarget;
        void reconcileVisibleQueryErrorToasts();
    });
    let formTitle = $state("");
    let titleError = $state("");
    let titleInputEl = $state<HTMLInputElement>();
    let recurrenceDraft = $state("");
    let formTags = $state<TagInfo[]>([]);
    let formSession = 0;
    let pending = $state(false);

    $effect(() => {
        void listId;
        void open;
        formSession++;
        formTarget = null;
        confirmDeleteTarget = null;
    });

    let confirmDeleteTarget = $state<ScheduleInfo | null>(null);

    function invalidate() {
        queryClient.invalidateQueries({
            queryKey: queryKeys.schedules,
        });
    }

    const createMut = createMutation(() => ({
        mutationFn: (input: RouterInputs["schedules"]["create"]) =>
            trpc.schedules.create.mutate(input),
        onSuccess: invalidate,
    }));

    const updateMut = createMutation(() => ({
        mutationFn: (input: RouterInputs["schedules"]["update"]) =>
            trpc.schedules.update.mutate(input),
        onSuccess: invalidate,
    }));

    const deleteMut = createMutation(() => ({
        mutationFn: (
            scheduleId: RouterInputs["schedules"]["delete"]["scheduleId"],
        ) => trpc.schedules.delete.mutate({ scheduleId }),
        onSuccess: invalidate,
    }));

    function openNewForm() {
        formSession++;
        formTarget = "new";
        formTitle = "";
        titleError = "";
        formTags = [];
    }

    function openEditForm(schedule: ScheduleInfo) {
        formSession++;
        formTarget = schedule;
        formTitle = schedule.title;
        titleError = "";
        formTags = schedule.tags;
    }

    function closeForm() {
        formSession++;
        formTarget = null;
    }

    async function handleRecurrenceSubmit(
        input: Pick<RouterInputs["schedules"]["create"], "rrule">,
        isCurrent: () => boolean,
    ) {
        const title = formTitle.trim();
        if (!title) {
            titleError = "タイトルを入力してください。";
            titleInputEl?.focus();
            return;
        }
        if (listId === null || formTarget === null || pending) return;
        const session = formSession;
        const snapshot = JSON.stringify([formTitle, formTags, formTarget]);
        const target = formTarget;
        const targetListId = listId;
        const tags = formTags.map((tag) => ({ ...tag }));
        pending = true;
        try {
            if (target === "new") {
                await createMut.mutateAsync({
                    listId: targetListId,
                    title,
                    tags,
                    rrule: input.rrule,
                });
            } else {
                await updateMut.mutateAsync({
                    scheduleId: target.id,
                    title,
                    tags,
                    rrule: input.rrule,
                });
            }
            if (
                session === formSession &&
                open &&
                targetListId === listId &&
                isCurrent() &&
                snapshot === JSON.stringify([formTitle, formTags, formTarget])
            )
                closeForm();
        } catch (error) {
            showErrorToast(extractErrorMessage(error));
        } finally {
            pending = false;
        }
    }

    async function handleToggle(schedule: ScheduleInfo) {
        try {
            await updateMut.mutateAsync({
                scheduleId: schedule.id,
                enabled: !schedule.enabled,
            });
        } catch (error) {
            showErrorToast(extractErrorMessage(error));
        }
    }

    function requestDelete(schedule: ScheduleInfo) {
        confirmDeleteTarget = schedule;
    }

    async function confirmDelete() {
        const target = confirmDeleteTarget;
        confirmDeleteTarget = null;
        if (!target) return;
        try {
            await deleteMut.mutateAsync(target.id);
        } catch (error) {
            showErrorToast(extractErrorMessage(error));
        }
    }
</script>

<ConfirmDialog
    open={confirmDeleteTarget !== null}
    title="定期TODOの削除"
    message="この定期TODOを削除しますか？"
    confirmLabel="削除"
    variant="danger"
    onConfirm={confirmDelete}
    onCancel={() => (confirmDeleteTarget = null)}
/>

<Dialog
    {open}
    title={formTarget === null
        ? "定期TODO"
        : formTarget === "new"
          ? "定期TODOの追加"
          : "定期TODOの編集"}
    widthClass="max-w-lg"
    onClose={formTarget === null ? onClose : closeForm}
    draft={formTarget === null
        ? undefined
        : JSON.stringify([formTitle, formTags, recurrenceDraft])}
    testId="schedule-dialog"
>
    {#if formTarget !== null}
        <div class="mb-4">
            <label class={fieldLabelClass} for="schedule-title">
                タイトル
            </label>
            <input
                id="schedule-title"
                bind:this={titleInputEl}
                oninput={() => (titleError = "")}
                aria-invalid={titleError ? "true" : undefined}
                aria-describedby={titleError
                    ? "schedule-title-error"
                    : undefined}
                type="text"
                bind:value={formTitle}
                class="w-full {inputClass}"
                data-testid="schedule-title-input"
            />
            {#if titleError}<p
                    id="schedule-title-error"
                    role="alert"
                    class="mt-1 {errorTextClass}"
                >
                    {titleError}
                </p>{/if}
        </div>
        <div class="mb-4">
            <span class={fieldLabelClass}> タグ </span>
            <TagEditor bind:tags={formTags} candidates={[]} />
        </div>
        <RecurrenceEditor
            {pending}
            value={formTarget === "new" ? null : formTarget}
            onSubmit={handleRecurrenceSubmit}
            bind:draft={recurrenceDraft}
        />
    {:else}
        <div class="relative flex">
            <BusyIndicator busy={schedulesQuery.isPending} label="読み込み中" />
        </div>
        {#if !schedulesQuery.isPending && schedulesQuery.isError && schedulesQuery.data === undefined}
            <QueryError
                message="定期TODOを取得できませんでした。"
                queryKey={queryKeys.listSchedules(listId)}
                isFetching={schedulesQuery.isFetching}
                onRetry={() => schedulesQuery.refetch()}
            />
        {:else if !schedulesQuery.isPending}
            <ScheduleList
                {schedules}
                onEdit={openEditForm}
                onToggle={handleToggle}
                onDelete={requestDelete}
            />
        {/if}
        <Button
            onclick={openNewForm}
            variant="primary"
            class="mt-4 w-full"
            data-testid="schedule-add-btn"
        >
            定期TODOを追加
        </Button>
    {/if}
</Dialog>
