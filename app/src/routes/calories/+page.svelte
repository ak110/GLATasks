<script lang="ts">
    import { createCalorieDeletion } from "#lib/client/calorie-deletion.svelte.ts";
    import { formatLocalMinute } from "#lib/date-time.ts";
    import { leadTextClass } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import PageBody from "#lib/components/layout/PageBody.svelte";
    import { goto } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import {
        CALORIE_WINDOW_PARAM,
        readCalorieWindow,
    } from "#lib/client/calorie-window.ts";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { queryKeys } from "#lib/client/query-options.ts";
    import {
        calorieItemsOptions,
        calorieRecordsOptions,
        calorieAutoRecordsOptions,
        calorieSummaryOptions,
    } from "#lib/client/query-options.ts";
    import {
        invalidateEventQueries,
        subscribeQueryEvents,
    } from "#lib/client/query-sync.ts";
    import { getDeviceTimeZone } from "#lib/date-time.ts";

    import { createLocalId, outbox } from "#lib/client/outbox/index.ts";
    import { recordBase } from "#lib/client/outbox/operations.ts";
    import { createRecordRebaser } from "#lib/client/outbox/record-rebase.ts";
    import { overlayRecords } from "#lib/client/outbox/overlay.ts";
    import type { DraftSubmission } from "#lib/client/ui/drafts.svelte.ts";
    import UnsentIcon from "#lib/components/ui/UnsentIcon.svelte";
    import { onMount, tick, untrack } from "svelte";
    import type { Attachment } from "svelte/attachments";
    import {
        createMutation,
        createQuery,
        useQueryClient,
        keepPreviousData,
        type QueryKey,
    } from "@tanstack/svelte-query";

    import Header from "#lib/components/layout/Header.svelte";
    import CalorieAchievement from "#lib/components/calories/CalorieAchievement.svelte";
    import CalorieAutoRecordPanel from "#lib/components/calories/CalorieAutoRecordPanel.svelte";
    import CalorieBulkControls from "#lib/components/calories/CalorieBulkControls.svelte";
    import CalorieCsvControls from "#lib/components/calories/CalorieCsvControls.svelte";
    import CalorieGoalForm from "#lib/components/calories/CalorieGoalForm.svelte";
    import CalorieItemTable from "#lib/components/calories/CalorieItemTable.svelte";
    import CalorieRecordTable from "#lib/components/calories/CalorieRecordTable.svelte";
    import CalorieSummary from "#lib/components/calories/CalorieSummary.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import { createLastValue } from "#lib/client/last-value.svelte.ts";
    import { startMinuteTicker } from "#lib/client/minute-ticker.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import {
        ResponseDecryptionError,
        trpc,
        type RouterInputs,
        type RouterOutputs,
    } from "#lib/client/trpc.ts";
    import { operationContext } from "#lib/client/failed-operation.ts";

    type RecordsData = RouterOutputs["calories"]["records"];
    type RecordRow = RecordsData["records"][number];

    const queryClient = useQueryClient();
    const currentUrl = $derived(page.shallow?.url ?? page.url);
    const windowOffset = $derived(readCalorieWindow(currentUrl.searchParams));

    function changeWindow(offset: number) {
        windowChangeOrigin =
            document.activeElement instanceof HTMLElement
                ? document.activeElement
                : undefined;
        const url = new URL(currentUrl.href);
        if (offset === 0) {
            url.searchParams.delete(CALORIE_WINDOW_PARAM);
        } else {
            url.searchParams.set(CALORIE_WINDOW_PARAM, String(offset));
        }
        const search = url.search ? (`?${url.search.slice(1)}` as const) : "";
        const hash = url.hash ? (`#${url.hash.slice(1)}` as const) : "";
        void goto(resolve(`/calories${search}${hash}`), {
            shallow: true,
            replace: true,
            state: page.state,
        });
    }

    $effect(() => {
        if (
            windowOffset === 0 &&
            currentUrl.searchParams.has(CALORIE_WINDOW_PARAM)
        ) {
            changeWindow(0);
        }
    });
    let windowChangeOrigin: HTMLElement | undefined;
    let recordAddItemName = $state("");
    let itemAddName = $state("");
    const filterKeywords = $derived(
        [recordAddItemName, itemAddName]
            .map((value) => value.trim())
            .filter((keyword) => keyword !== ""),
    );

    function clearFilter() {
        recordAddItemName = "";
        itemAddName = "";
    }
    const zone = getDeviceTimeZone();
    const { tzOffsetMinutes } = zone;
    const recordsInput = $derived({ windowOffset, ...zone });

    const itemsQuery = createQuery(() => calorieItemsOptions());
    const recordsQuery = createQuery(() => ({
        ...calorieRecordsOptions(recordsInput),
        placeholderData: keepPreviousData,
    }));
    const autoRecordsQuery = createQuery(() => calorieAutoRecordsOptions());
    const summaryQuery = createQuery(() =>
        calorieSummaryOptions(tzOffsetMinutes),
    );

    const invalidateCalories = () =>
        invalidateEventQueries(queryClient, SSE_EVENTS.caloriesUpdated);
    const invalidatePreferences = () =>
        invalidateEventQueries(queryClient, SSE_EVENTS.usersPreferencesUpdated);
    subscribeQueryEvents(queryClient, [
        SSE_EVENTS.caloriesUpdated,
        SSE_EVENTS.usersPreferencesUpdated,
    ]);

    onMount(() =>
        startMinuteTicker(() => {
            void queryClient.invalidateQueries({
                queryKey: queryKeys.calorieSummary,
            });
        }),
    );

    const createItemMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["calories"]["createItem"]) =>
            trpc.calories.createItem.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const updateItemMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["calories"]["updateItem"]) =>
            trpc.calories.updateItem.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const deleteItemMutation = createMutation(() => ({
        mutationFn: (
            itemId: RouterInputs["calories"]["deleteItem"]["itemId"],
        ) => trpc.calories.deleteItem.mutate({ itemId }),
        onSuccess: invalidateCalories,
    }));
    function recordView(input: { itemId?: number; temporaryName?: string }) {
        const item = items.find(({ id }) => id === input.itemId);
        return {
            itemName: input.temporaryName ?? item?.name ?? "",
            itemKcal: item?.kcal ?? null,
        };
    }
    const recordRebaser = createRecordRebaser();
    const refreshUnlessQueued = ({ queued }: { queued: boolean }) =>
        queued ? undefined : invalidateCalories();
    const createRecordMutation = createMutation(() => ({
        networkMode: "always" as const,
        mutationFn: async ({
            requestId,
            ...input
        }: RouterInputs["calories"]["createRecord"]) =>
            outbox.submit({
                kind: "record.create",
                afterId: recordsView?.records.reduce(
                    (max, row) => Math.max(max, row.id),
                    0,
                ),
                ...(await createLocalId()),
                requestId: requestId ?? crypto.randomUUID(),
                input,
                view: recordView(input),
            }),
        onSuccess: refreshUnlessQueued,
    }));
    const updateRecordMutation = createMutation(() => ({
        networkMode: "always" as const,
        mutationFn: ({
            input: { recordId, ...input },
            previous,
        }: {
            input: RouterInputs["calories"]["updateRecord"];
            previous: {
                record: RecordRow;
                openedAt: number;
                draft?: DraftSubmission;
            };
        }) =>
            outbox.submit({
                kind: "record.update",
                target: recordId,
                input,
                base: recordRebaser.rebase(
                    outbox.resolveId(recordId),
                    recordBase(previous.record),
                    previous.openedAt,
                    input,
                ),
                view: recordView(input),
                draft: previous.draft,
            }),
        onSuccess: async (result, { input, previous }) => {
            await refreshUnlessQueued(result);
            if (result.conflict) return;
            recordRebaser.accept(
                outbox.resolveId(input.recordId),
                recordBase(previous.record),
                input,
            );
        },
    }));
    const deleteRecordMutation = createMutation(() => ({
        mutationFn: (
            recordId: RouterInputs["calories"]["deleteRecord"]["recordId"],
        ) => trpc.calories.deleteRecord.mutate({ recordId }),
        onSuccess: invalidateCalories,
    }));
    const updateGoalMutation = createMutation(() => ({
        mutationFn: (
            calorieGoalKcal: NonNullable<
                RouterInputs["users"]["updatePreferences"]["calorieGoalKcal"]
            >,
        ) =>
            trpc.users.updatePreferences.mutate(
                { calorieGoalKcal },
                operationContext("1日目標の保存"),
            ),
        onSuccess: invalidatePreferences,
    }));
    const exportRecordsMutation = createMutation(() => ({
        networkMode: "always" as const,
        meta: { failureShownIn: "calorie-csv-export-failure" },
        mutationFn: () =>
            trpc.calories.allRecords.query(
                undefined,
                operationContext("記録のエクスポート"),
            ),
    }));
    const importItemsMutation = createMutation(() => ({
        meta: { failureShownIn: "calorie-csv-failure" },
        mutationFn: (rows: RouterInputs["calories"]["importItems"]["rows"]) =>
            trpc.calories.importItems.mutate({ rows }),
        onSuccess: invalidateCalories,
    }));
    const importRecordsMutation = createMutation(() => ({
        meta: { failureShownIn: "calorie-csv-failure" },
        mutationFn: (rows: RouterInputs["calories"]["importRecords"]["rows"]) =>
            trpc.calories.importRecords.mutate({
                rows,
                ...getDeviceTimeZone(),
            }),
        onSuccess: invalidateCalories,
    }));

    const bulkCreateMutation = createMutation(() => ({
        meta: { failureShownIn: "calorie-bulk-failure" },
        mutationFn: (input: RouterInputs["calories"]["bulkCreateRecords"]) =>
            trpc.calories.bulkCreateRecords.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const bulkDeleteMutation = createMutation(() => ({
        meta: { failureShownIn: "calorie-bulk-failure" },
        mutationFn: (input: RouterInputs["calories"]["bulkDeleteRecords"]) =>
            trpc.calories.bulkDeleteRecords.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const createAutoRecordMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["calories"]["createAutoRecord"]) =>
            trpc.calories.createAutoRecord.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const updateAutoRecordMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["calories"]["updateAutoRecord"]) =>
            trpc.calories.updateAutoRecord.mutate(input),
        onSuccess: invalidateCalories,
    }));
    const deleteAutoRecordMutation = createMutation(() => ({
        mutationFn: (
            autoRecordId: RouterInputs["calories"]["deleteAutoRecord"]["autoRecordId"],
        ) => trpc.calories.deleteAutoRecord.mutate({ autoRecordId }),
        onSuccess: invalidateCalories,
    }));

    const items = $derived(itemsQuery.data ?? []);
    const autoRecords = $derived(autoRecordsQuery.data ?? []);
    const lastRecords = createLastValue(() => recordsQuery.data);
    let restoreRecordsFocusOnSuccess = false;
    $effect(() => {
        if (
            !recordsQuery.isSuccess ||
            recordsQuery.isPlaceholderData ||
            !itemsQuery.data
        )
            return;
        windowChangeOrigin = undefined;
        if (!restoreRecordsFocusOnSuccess) return;
        restoreRecordsFocusOnSuccess = false;
        void tick().then(() => {
            if (isFocusUnclaimed()) focusRecordsControl();
        });
    });
    const recordsView = $derived(lastRecords.current);
    const staleRecordsNotice = $derived.by(() => {
        if (recordsQuery.data !== undefined || recordsView === undefined)
            return undefined;
        const failed =
            windowOffset === 0
                ? "直近30日"
                : `直近30日より${windowOffset}区間前の30日`;
        const { startDate, endDate } = recordsView.period;
        return `取得できなかった期間: ${failed}。表示中の記録は、前回取得した${startDate}〜${endDate}のものです。`;
    });
    const recordOverlay = $derived(
        overlayRecords(
            recordsView?.records ?? [],
            outbox.entries,
            {
                offset: recordsView?.windowOffset ?? windowOffset,
                period: recordsView?.period,
                ...zone,
                now: new Date(),
            },
            outbox.createdRecords,
        ),
    );
    const isLoading = $derived(
        itemsQuery.isLoading ||
            recordsQuery.isLoading ||
            summaryQuery.isLoading ||
            autoRecordsQuery.isLoading,
    );

    let itemsArea = $state<HTMLElement>();
    // pyfltr: allow-comment — 狭い画面では、品目名で絞り込むと上にある記録の一覧も伸び縮みする。入力中の欄が画面の外へ動かないよう、動いた分だけスクロールする。
    $effect.pre(() => {
        void filterKeywords;
        const area = untrack(() => itemsArea);
        if (!area?.contains(document.activeElement)) return;
        const before = area.getBoundingClientRect().top;
        void tick().then(() =>
            area
                .closest('[data-testid="page-scroll-area"]')
                ?.scrollBy(0, area.getBoundingClientRect().top - before),
        );
    });

    let recordsArea = $state<HTMLElement>();
    let lastRecordsControl: { id: string; label: string } | undefined;
    const RECORDS_CONTROL_SELECTOR =
        "button:enabled, input:enabled, select:enabled, textarea:enabled, a[href]";
    function isFocusUnclaimed() {
        const active = document.activeElement;
        return (
            active === null ||
            active === document.body ||
            active === recordsArea ||
            active.matches(":disabled")
        );
    }
    function rememberRecordsControl(event: FocusEvent) {
        if (!(event.target instanceof HTMLElement)) return;
        if (event.target.closest('[role="alert"]')) return;
        lastRecordsControl = {
            id: event.target.id,
            label: event.target.textContent.trim(),
        };
    }
    function findLastRecordsControl(area: HTMLElement) {
        const controls = [
            ...area.querySelectorAll<HTMLElement>(RECORDS_CONTROL_SELECTOR),
        ];
        const last = lastRecordsControl;
        if (!last) return undefined;
        if (last.id) return controls.find((control) => control.id === last.id);
        const sameLabel = controls.filter(
            (control) =>
                control instanceof HTMLButtonElement &&
                control.textContent.trim() === last.label,
        );
        return sameLabel.length === 1 ? sameLabel[0] : undefined;
    }
    function focusRecordsControl() {
        const area = recordsArea;
        if (!area) return undefined;
        const control =
            findLastRecordsControl(area) ??
            area.querySelector<HTMLButtonElement>("nav button:not(:disabled)");
        control?.focus();
        return control ?? undefined;
    }
    const recordsRetryFocus: Attachment<HTMLButtonElement> = (button) => {
        void recordsQuery.errorUpdatedAt;
        restoreRecordsFocusOnSuccess = false;
        const origin = windowChangeOrigin;
        windowChangeOrigin = undefined;
        if (
            isFocusUnclaimed() ||
            (origin !== undefined && document.activeElement === origin)
        )
            button.focus();
        return () => {
            void tick().then(() => {
                if (recordsQuery.error || !isFocusUnclaimed()) return;
                const control = focusRecordsControl();
                if (!control && recordsQuery.isFetching)
                    recordsArea?.focus({ preventScroll: true });
                if (
                    recordsQuery.isPlaceholderData ||
                    (!control && recordsQuery.isFetching)
                ) {
                    windowChangeOrigin = control;
                    restoreRecordsFocusOnSuccess = true;
                }
            });
        };
    };

    const deletion = createCalorieDeletion<RecordRow>(
        (id) => deleteRecordMutation.mutateAsync(id),
        () => recordsArea,
    );
</script>

<svelte:head>
    <title>カロリー - GLATasks</title>
</svelte:head>

<Header page="calories" {isLoading} />

{#snippet queryStatus(
    label: string,
    query: {
        data: unknown;
        isPending: boolean;
        error: Error | null;
        isFetching: boolean;
        refetch: () => Promise<unknown>;
    },
    queryKey: QueryKey,
    retryAttachment?: Attachment<HTMLButtonElement>,
    detail?: string,
)}
    {#if query.error && query.data === undefined}
        <QueryError
            message={`${label}を取得できませんでした。`}
            {queryKey}
            isFetching={query.isFetching}
            onRetry={() => query.refetch()}
            {retryAttachment}
            class="mb-3"
        >
            {#if query.error.cause instanceof ResponseDecryptionError}
                <p>ページを再読み込みしてください</p>
            {/if}
            {#if detail}
                <p>{detail}</p>
            {/if}
        </QueryError>
    {/if}
    <div class="relative flex items-center gap-2">
        {#if !query.error && query.isPending}
            <span aria-hidden="true" class={leadTextClass}>
                {label}
            </span>
        {/if}
        <BusyIndicator
            busy={!query.error && query.isPending}
            label={`${label}を取得中`}
        />
    </div>
{/snippet}

{#snippet goalForm()}
    {#if summaryQuery.data}
        <CalorieGoalForm
            goalKcal={summaryQuery.data.goalKcal}
            saving={updateGoalMutation.isPending}
            onSaveGoal={(goal) => updateGoalMutation.mutateAsync(goal)}
        />
    {/if}
{/snippet}

<!-- pyfltr: allow-comment(判断の理由) — 利用者の決定: 題名と1日目標は、幅が足りれば1行に置く（20261230-230157-602.md） -->
<PageBody title="カロリー" actions={goalForm}>
    {@render queryStatus(
        "カロリー集計",
        summaryQuery,
        queryKeys.calorieSummaryAt(tzOffsetMinutes),
    )}
    {#if summaryQuery.data}
        {#if recordOverlay.unsentIds.size > 0}
            <p
                class="text-sub mb-2 flex items-center gap-1 text-base"
                data-testid="calorie-unsent-notice"
            >
                <UnsentIcon />
                送信していない記録は、送信が終わると集計に入ります。
            </p>
        {/if}
        <CalorieSummary
            periods={summaryQuery.data.periods}
            goalKcal={summaryQuery.data.goalKcal}
        />
        <CalorieAchievement achievement={summaryQuery.data.achievement} />
    {/if}
    <!-- pyfltr: allow-comment(判断の理由) — 利用者の決定: 記録と品目は、1024pxより狭い幅でも横に並べる（20261230-230157-602.md） -->
    <div class="mt-5 grid gap-5 md:grid-cols-[1.4fr_1fr]">
        <div
            bind:this={recordsArea}
            tabindex="-1"
            class="min-w-0"
            onfocusin={rememberRecordsControl}
        >
            {@render queryStatus(
                "記録",
                recordsQuery,
                queryKeys.calorieRecords(recordsInput),
                recordsRetryFocus,
                staleRecordsNotice,
            )}
            {#if recordsView && itemsQuery.data}
                <CalorieRecordTable
                    {items}
                    records={recordOverlay.rows}
                    unsentIds={recordOverlay.unsentIds}
                    {windowOffset}
                    period={recordsView.period}
                    loadingPeriod={recordsQuery.isPlaceholderData}
                    onWindowChange={changeWindow}
                    onCreate={(input) =>
                        createRecordMutation.mutateAsync(input)}
                    onUpdate={(input, previous) =>
                        updateRecordMutation.mutateAsync({
                            input,
                            previous,
                        })}
                    onDelete={deletion.open}
                    bind:addItemName={recordAddItemName}
                    {filterKeywords}
                    onClearFilter={clearFilter}
                />
            {/if}
        </div>
        <div bind:this={itemsArea} class="min-w-0">
            {@render queryStatus("品目", itemsQuery, queryKeys.calorieItems)}
            {#if itemsQuery.data}
                <CalorieItemTable
                    {items}
                    onCreate={(input) => createItemMutation.mutateAsync(input)}
                    onUpdate={(input) => updateItemMutation.mutateAsync(input)}
                    onDelete={(itemId) =>
                        deleteItemMutation.mutateAsync(itemId)}
                    bind:addName={itemAddName}
                    {filterKeywords}
                    onClearFilter={clearFilter}
                />
            {/if}
        </div>
    </div>
    <div class="mt-5 grid gap-5 md:grid-cols-2">
        <div>
            {@render queryStatus(
                "自動記録",
                autoRecordsQuery,
                queryKeys.calorieAutoRecords,
            )}
            {#if autoRecordsQuery.data && itemsQuery.data}
                <CalorieAutoRecordPanel
                    {items}
                    {autoRecords}
                    onCreate={(input) =>
                        createAutoRecordMutation.mutateAsync(input)}
                    onUpdate={(input) =>
                        updateAutoRecordMutation.mutateAsync(input)}
                    onDelete={(autoRecordId) =>
                        deleteAutoRecordMutation.mutateAsync(autoRecordId)}
                />
            {/if}
        </div>
        {#if itemsQuery.data}
            <CalorieBulkControls
                {items}
                onBulkCreate={(input) => bulkCreateMutation.mutateAsync(input)}
                onBulkDelete={(input) => bulkDeleteMutation.mutateAsync(input)}
            />
        {/if}
    </div>
    <div class="mt-5">
        {#if itemsQuery.data}
            <CalorieCsvControls
                {items}
                onExportRecords={() => exportRecordsMutation.mutateAsync()}
                onImportItems={(rows) => importItemsMutation.mutateAsync(rows)}
                onImportRecords={(rows) =>
                    importRecordsMutation.mutateAsync(rows)}
            />
        {/if}
    </div>
</PageBody>

<ConfirmDialog
    open={deletion.target !== undefined}
    title="記録の削除"
    message={deletion.target
        ? `${formatLocalMinute(new Date(deletion.target.consumedAt))}の「${deletion.target.itemName}」を削除しますか？`
        : ""}
    confirmLabel="削除"
    variant="danger"
    confirmDisabled={deletion.confirmDisabled}
    busyLabel={deletion.busyLabel}
    onConfirm={deletion.confirm}
    onCancel={deletion.cancel}
/>
