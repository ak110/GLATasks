<script lang="ts">
    import { withTag } from "#lib/tag-palette.ts";
    import { tick } from "svelte";
    import { restoreFocusAfterTick } from "#lib/client/ui/restore-focus.ts";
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
    import TagEditor from "#lib/components/tasks/TagEditor.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import RecurrenceEditor from "./RecurrenceEditor.svelte";
    import {
        buildRrule,
        defaultRecurrence,
        loadRecurrence,
        startDateOf,
        type RecurrenceFields,
    } from "./recurrence-form.ts";
    import { describeSchedule } from "#lib/schedule-utils.ts";
    import { createDraft, submitDraft } from "#lib/client/ui/drafts.svelte.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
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
    let recurrence = $state<RecurrenceFields>(defaultRecurrence());
    let formTags = $state<TagInfo[]>([]);
    let formTagInput = $state("");
    let startDate = $state.raw(startDateOf(undefined));
    let formSession = 0;
    let listEl = $state<HTMLElement>();
    let addButtonEl = $state<HTMLButtonElement | null>(null);
    let pending = $state(false);

    const draft = createDraft({
        key: () => {
            if (formTarget === null || listId === null) return;
            return formTarget === "new"
                ? draftKeys.scheduleAdd(listId)
                : draftKeys.scheduleEdit(formTarget.id);
        },
        read: () => ({
            title: formTitle,
            tags: formTags.map(({ name, color }) => ({ name, color })),
            tagInput: formTagInput,
            recurrence,
        }),
        apply: (value) => {
            formTitle = value.title;
            formTags = value.tags;
            formTagInput = value.tagInput;
            recurrence = { ...value.recurrence };
        },
        normalize: (value) => ({
            ...value,
            title: value.title.trim(),
            tags: withTag(value.tags, value.tagInput),
            tagInput: "",
        }),
    });
    type FormValue = Parameters<typeof draft.open>[0];

    function describeForm(value: FormValue): string {
        const { timeStr, endCondition, count, untilDateStr } = value.recurrence;
        let rule = "未入力の繰り返し";
        // pyfltr: allow-comment — 時刻などを空にした書きかけでは、繰り返しを組み立てられない。
        try {
            rule = describeSchedule(buildRrule(value.recurrence, startDate));
        } catch {}
        const end =
            endCondition === "count"
                ? `${count}回`
                : endCondition === "until"
                  ? `${untilDateStr}まで`
                  : "無期限";
        return [
            value.title,
            `タグ: ${value.tags.map((tag) => tag.name).join("、") || "なし"}`,
            `${rule} ${timeStr}`,
            `終了条件: ${end}`,
        ].join("\n");
    }

    $effect(() => {
        void listId;
        void open;
        formSession++;
        draft.close();
        formTarget = null;
        confirmDeleteTarget = null;
    });

    let confirmDeleteTarget = $state<ScheduleInfo | null>(null);

    function invalidate() {
        return queryClient.invalidateQueries({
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

    async function focusForm() {
        await tick();
        titleInputEl?.focus();
    }

    function openNewForm() {
        formSession++;
        formTarget = "new";
        titleError = "";
        startDate = startDateOf(undefined);
        draft.open(
            {
                title: "",
                tags: [],
                tagInput: "",
                recurrence: defaultRecurrence(),
            },
            "add",
        );
        void focusForm();
    }

    function openEditForm(schedule: ScheduleInfo) {
        formSession++;
        formTarget = schedule;
        titleError = "";
        startDate = startDateOf(schedule.rrule);
        draft.open(
            {
                title: schedule.title,
                tags: schedule.tags,
                tagInput: "",
                recurrence: loadRecurrence(schedule.rrule),
            },
            "edit",
        );
        void focusForm();
    }

    function closeForm() {
        const edited =
            formTarget === null || formTarget === "new"
                ? undefined
                : formTarget.id;
        formSession++;
        draft.close();
        formTarget = null;
        void focusList(edited);
    }

    async function focusList(edited: ScheduleInfo["id"] | undefined) {
        await tick();
        const editButton = listEl?.querySelector<HTMLElement>(
            `[data-schedule-id="${edited}"] button`,
        );
        (editButton ?? addButtonEl)?.focus();
    }

    async function handleRecurrenceSubmit(rrule: string) {
        const title = formTitle.trim();
        if (!title) {
            titleError = "タイトルを入力してください。";
            titleInputEl?.focus();
            return;
        }
        if (listId === null || formTarget === null || pending) return;
        const session = formSession;
        const submission = draft.submission();
        const target = formTarget;
        const targetListId = listId;
        const tags = withTag(formTags, formTagInput).map((tag) => ({ ...tag }));
        pending = true;
        try {
            let unchanged = false;
            const saved = await submitDraft(submission, async () => {
                try {
                    if (target === "new")
                        await createMut.mutateAsync({
                            listId: targetListId,
                            title,
                            tags,
                            rrule,
                        });
                    else
                        await updateMut.mutateAsync({
                            scheduleId: target.id,
                            title,
                            tags,
                            rrule,
                        });
                } catch {
                    return false;
                }
                unchanged = submission.value === draft.submission().value;
                return true;
            });
            if (
                saved &&
                session === formSession &&
                open &&
                targetListId === listId &&
                unchanged
            )
                closeForm();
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
        } catch {}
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
            await restoreFocusAfterTick(() => addButtonEl);
        } catch {}
    }
</script>

<ConfirmDialog
    open={confirmDeleteTarget !== null}
    title="定期TODOの削除"
    message={confirmDeleteTarget
        ? `「${confirmDeleteTarget.title}」を削除しますか？`
        : ""}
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
    {onClose}
    initialFocus={() => titleInputEl}
    testId="schedule-dialog"
>
    {#if draft.conflict}
        <DraftChoice
            {draft}
            describe={describeForm}
            focus={() => titleInputEl}
        />
    {:else if formTarget !== null}
        <div data-draft>
            <DraftRestore {draft} focus={() => titleInputEl} class="mb-4" />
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
            <div
                class="mb-4"
                role="group"
                aria-labelledby="schedule-tags-label"
            >
                <span id="schedule-tags-label" class={fieldLabelClass}>
                    タグ
                </span>
                <TagEditor
                    bind:tags={formTags}
                    bind:input={formTagInput}
                    candidates={[]}
                />
            </div>
            <RecurrenceEditor
                {pending}
                {startDate}
                submitLabel={formTarget === "new" ? "追加" : "保存"}
                onSubmit={handleRecurrenceSubmit}
                onCancel={closeForm}
                bind:fields={recurrence}
            />
        </div>
    {:else}
        <div class="relative flex">
            <BusyIndicator busy={schedulesQuery.isPending} label="読み込み中" />
        </div>
        {#if !schedulesQuery.isPending && schedulesQuery.isError && schedulesQuery.data === undefined}
            <QueryError
                message="定期TODOを取得できませんでした。"
                queryKey={queryKeys.listSchedules(listId)}
                isFetching={schedulesQuery.isFetching}
                onRetry={() => {
                    addButtonEl?.focus();
                    return schedulesQuery.refetch();
                }}
            />
        {:else if !schedulesQuery.isPending}
            <div bind:this={listEl}>
                <ScheduleList
                    {schedules}
                    onEdit={openEditForm}
                    onToggle={handleToggle}
                    onDelete={requestDelete}
                />
            </div>
        {/if}
        <Button
            onclick={openNewForm}
            bind:element={addButtonEl}
            variant="primary"
            class="mt-4 w-full"
            data-testid="schedule-add-btn"
        >
            定期TODOを追加
        </Button>
    {/if}
</Dialog>
