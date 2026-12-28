<script module lang="ts">
    const defaultsMeta = { dismissOnSuccess: true };
</script>

<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { emptyTextClass } from "#lib/components/ui/styles.ts";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import PageBody from "#lib/components/layout/PageBody.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import {
        invalidateEventQueries,
        subscribeQueryEvents,
    } from "#lib/client/query-sync.ts";
    import { restoreFocusAfterTick } from "#lib/client/ui/restore-focus.ts";
    import { onMount } from "svelte";
    import {
        timersOptions,
        preferencesOptions,
        queryKeys,
    } from "#lib/client/query-options.ts";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";

    import {
        createQuery,
        createMutation,
        useQueryClient,
    } from "@tanstack/svelte-query";
    import { trpc, type RouterInputs } from "#lib/client/trpc.ts";
    import { operationContext } from "#lib/client/failed-operation.ts";
    import { createDragReorder } from "#lib/actions/dnd-reorder.svelte.ts";
    import {
        TIMER_DEFAULT_BASE_MINUTES,
        TIMER_DEFAULT_ADJUST_MINUTES,
        TIMER_DEFAULT_RING_SECONDS,
    } from "#lib/schemas.ts";
    import type { TimerFormSubmission } from "#lib/client/timers/timer-form-types.ts";
    import { playStartBeep } from "#lib/client/timers/beep.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import type { TimerInfo, TimersResult } from "#lib/types.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import Header from "#lib/components/layout/Header.svelte";
    import TimerCard from "#lib/components/timers/TimerCard.svelte";
    import TimerEditDialog from "#lib/components/timers/TimerEditDialog.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";

    const queryClient = useQueryClient();

    type DialogState = {
        session: number;
        open: boolean;
        mode: "create" | "edit";
        ephemeral: boolean;
        timerId: number;
        name: string;
        timerMode: TimerFormSubmission["mode"];
        baseSeconds: number;
        targetMinutes: number | null;
        adjustMinutes: number;
        ringSeconds: number;
    };
    let dialog = $state<DialogState>({
        session: 0,
        open: false,
        mode: "create",
        ephemeral: false,
        timerId: 0,
        name: "",
        timerMode: "countdown",
        baseSeconds: TIMER_DEFAULT_BASE_MINUTES * 60,
        targetMinutes: null,
        adjustMinutes: TIMER_DEFAULT_ADJUST_MINUTES,
        ringSeconds: TIMER_DEFAULT_RING_SECONDS,
    });
    let nextSession = 0;
    let saving = $state.raw<{ session: number }>();

    type ConfirmDeleteTimerDialog =
        { open: false; timer?: TimerInfo } | { open: true; timer: TimerInfo };
    let confirmDeleteTimerDialog = $state<ConfirmDeleteTimerDialog>({
        open: false,
    });

    const preferencesQuery = createQuery(() => preferencesOptions());

    const updatePreferencesMutation = createMutation(() => ({
        meta: defaultsMeta,
        mutationFn: (input: RouterInputs["users"]["updatePreferences"]) =>
            trpc.users.updatePreferences.mutate(
                input,
                operationContext("タイマーの既定値の保存"),
            ),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.preferences }),
    }));

    const timersQuery = createQuery(() => ({
        ...timersOptions(),
    }));

    subscribeQueryEvents(queryClient, [
        SSE_EVENTS.timersUpdated,
        SSE_EVENTS.usersPreferencesUpdated,
    ]);

    function getTzOffset(timerId: number): number | undefined {
        const timer = timersList.find((t) => t.id === timerId);
        return timer?.mode === "alarm" ? getUtcOffsetMinutes() : undefined;
    }

    const createTimerMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["create"]) =>
            trpc.timers.create.mutate(input),
        onSuccess: () =>
            invalidateEventQueries(queryClient, SSE_EVENTS.timersUpdated),
    }));

    const updateTimerMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["update"]) =>
            trpc.timers.update.mutate(input),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const deleteTimerMutation = createMutation(() => ({
        mutationFn: (timerId: RouterInputs["timers"]["delete"]["timerId"]) =>
            trpc.timers.delete.mutate({ timerId }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const startTimerMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["start"]) =>
            trpc.timers.start.mutate(input),
        onSuccess: () => {
            void invalidateEventQueries(queryClient, SSE_EVENTS.timersUpdated);
            playStartBeep();
            if (
                typeof Notification !== "undefined" &&
                Notification.permission === "default"
            ) {
                Notification.requestPermission();
            }
        },
    }));

    const pauseTimerMutation = createMutation(() => ({
        mutationFn: (timerId: RouterInputs["timers"]["pause"]["timerId"]) =>
            trpc.timers.pause.mutate({ timerId }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const resetTimerMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["reset"]) =>
            trpc.timers.reset.mutate(input),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const adjustTimerMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["adjust"]) =>
            trpc.timers.adjust.mutate(input),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const setTimerTimeMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["setTime"]) =>
            trpc.timers.setTime.mutate(input),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const reorderTimersMutation = createMutation(() => ({
        mutationFn: (input: RouterInputs["timers"]["reorder"]) =>
            trpc.timers.reorder.mutate(input),
        onSettled: () =>
            queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
    }));

    const dnd = createDragReorder(() => timersList, handleReorderTimers);
    onMount(() => () => dnd.dispose());

    function handleReorderTimers(timerIds: number[]) {
        queryClient.setQueryData(
            queryKeys.timers,
            (old: TimersResult | undefined) => {
                if (!old) return old;
                const timerMap = new Map(old.timers.map((t) => [t.id, t]));
                const reordered = timerIds
                    .map((id) => timerMap.get(id))
                    .filter((t): t is TimerInfo => t !== undefined);
                return { ...old, timers: reordered };
            },
        );
        reorderTimersMutation.mutate({ timerIds });
    }

    const timersList = $derived(timersQuery.data?.timers ?? []);
    const isLoading = $derived(
        timersQuery.data === undefined && timersQuery.isLoading,
    );

    function openCreateDialog(ephemeral: boolean = false) {
        const prefs = preferencesQuery.data ?? {};
        dialog = {
            session: ++nextSession,
            open: true,
            mode: "create",
            ephemeral,
            timerId: 0,
            name: "",
            timerMode: prefs.mode ?? "countdown",
            baseSeconds: prefs.baseSeconds ?? TIMER_DEFAULT_BASE_MINUTES * 60,
            targetMinutes: null,
            adjustMinutes: prefs.adjustMinutes ?? TIMER_DEFAULT_ADJUST_MINUTES,
            ringSeconds: prefs.ringSeconds ?? TIMER_DEFAULT_RING_SECONDS,
        };
    }

    function openEditDialog(timer: TimerInfo) {
        dialog = {
            session: ++nextSession,
            open: true,
            mode: "edit",
            ephemeral: timer.ephemeral,
            timerId: timer.id,
            name: timer.name,
            timerMode: timer.mode,
            baseSeconds: timer.baseSeconds,
            targetMinutes: timer.targetMinutes,
            adjustMinutes: timer.adjustMinutes,
            ringSeconds: timer.ringSeconds,
        };
    }

    async function handleSaveAsDefault(
        preferences: RouterInputs["users"]["updatePreferences"],
    ) {
        try {
            await updatePreferencesMutation.mutateAsync(preferences);
            return true;
        } catch {
            return false;
        }
    }

    async function handleDialogSubmit(
        data: TimerFormSubmission,
    ): Promise<boolean> {
        if (saving?.session === dialog.session) return false;
        const request = { session: dialog.session };
        const target = { ...dialog };
        saving = request;
        try {
            if (target.mode === "create") {
                await createTimerMutation.mutateAsync({
                    name: data.name,
                    mode: data.mode,
                    baseSeconds: data.baseSeconds,
                    targetMinutes: data.targetMinutes ?? undefined,
                    tzOffsetMinutes: data.tzOffsetMinutes ?? undefined,
                    adjustMinutes: data.adjustMinutes,
                    ephemeral: target.ephemeral,
                    ringSeconds: data.ringSeconds,
                });
            } else {
                const keepAlarm =
                    target.timerMode === "alarm" &&
                    data.mode === "alarm" &&
                    target.targetMinutes === data.targetMinutes &&
                    timersList.some(
                        (timer) => timer.id === target.timerId && timer.running,
                    );
                await updateTimerMutation.mutateAsync({
                    timerId: target.timerId,
                    name: data.name,
                    ...(keepAlarm
                        ? {}
                        : {
                              mode: data.mode,
                              baseSeconds: data.baseSeconds,
                              targetMinutes: data.targetMinutes ?? undefined,
                              tzOffsetMinutes:
                                  data.tzOffsetMinutes ?? undefined,
                          }),
                    adjustMinutes: data.adjustMinutes,
                    ringSeconds: data.ringSeconds,
                });
            }
            return true;
        } catch {
            return false;
        } finally {
            if (saving === request) saving = undefined;
        }
    }

    function handleDelete(timer: TimerInfo, skipConfirm: boolean) {
        if (skipConfirm) {
            submitDeleteTimer(timer.id);
            return;
        }
        confirmDeleteTimerDialog = { open: true, timer };
    }

    let addButtonEl = $state<HTMLButtonElement | null>(null);

    async function submitDeleteTimer(timerId: number) {
        confirmDeleteTimerDialog.open = false;
        try {
            await deleteTimerMutation.mutateAsync(timerId);
            await restoreFocusAfterTick(() => addButtonEl);
        } catch {}
    }
</script>

<svelte:head>
    <title>タイマー - GLATasks</title>
</svelte:head>

<Header page="timers" {isLoading} />

<PageBody title="タイマー">
    {#snippet actions()}
        <Button
            onclick={() => openCreateDialog(false)}
            variant="primary"
            bind:element={addButtonEl}
            data-testid="timer-add-btn"
        >
            <Icon name="add" size="text" />追加
        </Button>
        <Button
            onclick={() => openCreateDialog(true)}
            variant="secondary"
            title="満了後に確認なしで削除できる使い切りタイマー"
            data-testid="timer-add-ephemeral-btn"
        >
            <Icon name="add" size="text" />一時追加
        </Button>
    {/snippet}

    {#if timersQuery.isError && timersQuery.data === undefined}
        <QueryError
            message="タイマーを取得できませんでした。"
            queryKey={queryKeys.timers}
            isFetching={timersQuery.isFetching}
            onRetry={() => timersQuery.refetch()}
        />
    {:else if timersList.length === 0 && !isLoading}
        <p class={emptyTextClass}>タイマーはありません</p>
    {:else}
        <div
            class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
            role={timersList.length > 0 ? "list" : undefined}
        >
            {#each timersList as timer (timer.id)}
                <TimerCard
                    {timer}
                    onStart={(id) =>
                        startTimerMutation.mutate({
                            timerId: id,
                            tzOffsetMinutes: getTzOffset(id),
                        })}
                    onPause={(id) => pauseTimerMutation.mutate(id)}
                    onReset={(id) =>
                        resetTimerMutation.mutate({
                            timerId: id,
                            tzOffsetMinutes: getTzOffset(id),
                        })}
                    onAdjust={(id, minutes) =>
                        adjustTimerMutation.mutate({
                            timerId: id,
                            minutes,
                        })}
                    onSetTime={(id, seconds, targetMinutes, tzOffsetMinutes) =>
                        setTimerTimeMutation.mutate({
                            timerId: id,
                            seconds,
                            targetMinutes: targetMinutes,
                            tzOffsetMinutes: tzOffsetMinutes,
                        })}
                    onEdit={openEditDialog}
                    onDelete={handleDelete}
                    isDragging={dnd.isActive && dnd.draggedId === timer.id}
                    dropIndicator={dnd.isActive && dnd.dropTargetId === timer.id
                        ? dnd.dropPosition
                        : null}
                    onDragStart={dnd.handleDragStart}
                />
            {/each}
        </div>
    {/if}
</PageBody>

<TimerEditDialog
    session={dialog.session}
    draftKey={dialog.mode === "create"
        ? draftKeys.timerAdd(dialog.ephemeral)
        : draftKeys.timerEdit(dialog.timerId)}
    open={dialog.open}
    mode={dialog.mode}
    ephemeral={dialog.ephemeral}
    name={dialog.name}
    timerMode={dialog.timerMode}
    baseSeconds={dialog.baseSeconds}
    targetMinutes={dialog.targetMinutes}
    adjustMinutes={dialog.adjustMinutes}
    ringSeconds={dialog.ringSeconds}
    onSubmit={handleDialogSubmit}
    submitting={saving?.session === dialog.session}
    onClose={() => (dialog.open = false)}
    onSaveAsDefault={dialog.mode === "create" ? handleSaveAsDefault : undefined}
/>

<ConfirmDialog
    open={confirmDeleteTimerDialog.open}
    title="タイマーの削除"
    message={confirmDeleteTimerDialog.timer?.name
        ? `「${confirmDeleteTimerDialog.timer.name}」を削除しますか？`
        : "このタイマーを削除しますか？"}
    confirmLabel="削除"
    variant="danger"
    onConfirm={() => {
        if (!confirmDeleteTimerDialog.open || !confirmDeleteTimerDialog.timer)
            return;
        submitDeleteTimer(confirmDeleteTimerDialog.timer.id);
    }}
    onCancel={() => (confirmDeleteTimerDialog.open = false)}
/>
