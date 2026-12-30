<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        FAVICON_BADGE_COLOR,
        UI_LAYERS,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import { invalidateEventQueries } from "#lib/client/query-sync.ts";
    import { notificationLayer } from "#lib/client/ui/notification-layer.ts";
    import { timersOptions, queryKeys } from "#lib/client/query-options.ts";

    import { createQuery, useQueryClient } from "@tanstack/svelte-query";
    import { trpc } from "#lib/client/trpc.ts";
    import { startLoopBeep, stopLoopBeep } from "#lib/client/timers/beep.ts";
    import {
        getServerOffset,
        getServerOffsetLowerBound,
        onOffsetChange,
    } from "#lib/client/timers/time-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import { subscribeOnMount } from "#lib/client/sse/sse-subscribe.ts";

    import {
        advanceAlarm,
        continuesNotification,
        syncAlarms,
        type AlarmRun,
    } from "#lib/client/timers/alarm-run.ts";
    import { SvelteMap } from "svelte/reactivity";
    import { onMount, onDestroy, untrack } from "svelte";
    import { resolve } from "$app/paths";

    const queryClient = useQueryClient();

    let localOffset = $state(getServerOffset());

    let runs = $state.raw<AlarmRun[]>([]);
    const alarms = $derived(runs.filter((run) => run.kind === "notifying"));
    const timeouts = new WeakMap<AlarmRun, ReturnType<typeof setTimeout>>();
    const notifications = new SvelteMap<number, Notification>();

    function clock() {
        return {
            now: Date.now(),
            offset: localOffset,
            lowerBound: getServerOffsetLowerBound(),
        };
    }

    function advance(run: AlarmRun) {
        if (!runs.includes(run)) return;
        applyRuns(
            runs.map((current) =>
                current === run ? advanceAlarm(run, clock()) : current,
            ),
        );
    }

    function applyRuns(next: AlarmRun[]) {
        const previous = runs;
        runs = next;
        for (const run of previous) {
            if (next.includes(run)) continue;
            clearTimeout(timeouts.get(run));
            timeouts.delete(run);
            if (
                run.kind === "notifying" &&
                !next.some((item) => continuesNotification(run, item))
            ) {
                stopLoopBeep(run.timer.id);
                notifications.get(run.timer.id)?.close?.();
                notifications.delete(run.timer.id);
            }
        }
        for (const run of next) {
            if (previous.includes(run)) continue;
            if ("due" in run) {
                timeouts.set(
                    run,
                    setTimeout(
                        () => advance(run),
                        Math.max(0, run.due - Date.now()),
                    ),
                );
                if (run.kind === "checking")
                    void queryClient.refetchQueries({
                        queryKey: queryKeys.timers,
                    });
            } else if (
                run.kind === "notifying" &&
                !previous.some((item) => continuesNotification(item, run))
            ) {
                handleAlarm(run);
            }
        }
    }

    onDestroy(() => applyRuns([]));

    let originalFaviconImg = $state.raw<HTMLImageElement | null>(null);
    let badgeFaviconUrl: string | null = null;
    const FAVICON_PATH = "/img/favicon-32.png";

    onMount(() => {
        const img = new Image();
        img.src = FAVICON_PATH;
        img.onload = () => {
            originalFaviconImg = img;
        };
        const unsubOffset = onOffsetChange((v) => {
            localOffset = v;
        });
        return () => {
            unsubOffset();
        };
    });
    const invalidateTimers = () =>
        invalidateEventQueries(queryClient, SSE_EVENTS.timersUpdated);
    subscribeOnMount({
        [SSE_EVENTS.timersUpdated]: {
            handler: invalidateTimers,
            fallback: invalidateTimers,
        },
    });

    function createBadgeFavicon(img: HTMLImageElement): string {
        const size = 32;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0, size, size);
        const r = 6;
        ctx.beginPath();
        ctx.arc(size - r, r, r, 0, Math.PI * 2);
        ctx.fillStyle = FAVICON_BADGE_COLOR;
        ctx.fill();
        return canvas.toDataURL("image/png");
    }

    function updateFavicon(href: string) {
        let link = document.querySelector(
            'link[rel="icon"]',
        ) as HTMLLinkElement | null;
        if (link) {
            link.href = href;
        }
    }

    $effect(() => {
        const timers = timersQuery.data?.timers ?? [];
        const hasCompletedTimer = timers.some((t) => t.expired && !t.running);
        if (hasCompletedTimer) {
            if (originalFaviconImg) {
                if (!badgeFaviconUrl) {
                    badgeFaviconUrl = createBadgeFavicon(originalFaviconImg);
                }
                updateFavicon(badgeFaviconUrl);
            }
        } else {
            badgeFaviconUrl = null;
            updateFavicon(FAVICON_PATH);
        }
    });

    const timersQuery = createQuery(() => ({
        ...timersOptions(),
        refetchInterval: 60 * 1000,
    }));
    // pyfltr: allow-comment — 満了の確認を予約する副作用を、取得の開始や失敗では動かさず、値が変わった時だけ動かす。
    const latestList = $derived(timersQuery.data);
    const timersUpdatedAt = $derived(timersQuery.dataUpdatedAt);

    function showNotification({
        timer: { id: timerId, name: timerName },
    }: AlarmRun) {
        if (
            typeof Notification === "undefined" ||
            Notification.permission !== "granted"
        ) {
            return;
        }
        const title = timerName ? `${timerName} 完了` : "タイマー完了";
        let notification: Notification;
        try {
            notification = new Notification(title, {
                tag: `timer-${timerId}`,
            });
        } catch (error) {
            if (!(error instanceof TypeError || error instanceof DOMException))
                throw error;
            console.warn(
                "ブラウザーの通知を作成できません。画面でタイマーの完了をお知らせします。",
                error,
            );
            return;
        }
        notifications.set(timerId, notification);
        notification.onclick = () => {
            window.focus();
            // eslint-disable-next-line no-restricted-syntax -- 利用者が通知を押して起こる遷移で、自動処理が表示中の画面を捨てるものではない
            window.location.href = resolve("/timers");
            notification.close();
        };
    }

    function handleAlarm(run: Extract<AlarmRun, { kind: "notifying" }>) {
        const timer = run.timer;
        startLoopBeep(timer.id, timer.ringSeconds);
        showNotification(run);

        if (run.source === "local") {
            console.warn(
                "タイマーの満了を端末で判定しました。次の一覧取得で状態を同期します。",
            );
            void queryClient.invalidateQueries({
                queryKey: queryKeys.timers,
                refetchType: "none",
            });
            return;
        }
        if (run.source === "initial") return;
        void trpc.timers.stop
            .mutate({
                timerId: timer.id,
                startedAt: timer.startedAt,
                runNumber: timer.runNumber,
            })
            .then(() =>
                queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
            )
            .catch(() => {
                console.warn(
                    "タイマーの停止を確認できませんでした。次の一覧取得で状態を同期します。",
                );
                return queryClient.invalidateQueries({
                    queryKey: queryKeys.timers,
                    refetchType: "none",
                });
            });
    }

    $effect(() => {
        void localOffset;
        const list = latestList;
        const updatedAt = timersUpdatedAt;
        if (!list) return;
        untrack(() =>
            applyRuns(
                syncAlarms(
                    runs,
                    list.timers,
                    list.serverTime,
                    updatedAt,
                    clock(),
                ),
            ),
        );
    });

    $effect(() => {
        const unavailable =
            timersQuery.fetchStatus === "paused" ||
            (timersQuery.fetchStatus === "idle" && timersQuery.isError);
        if (!unavailable) return;
        for (const run of runs) {
            if (run.kind !== "checking") continue;
            advance(run);
        }
    });
</script>

{#if alarms.length > 0}
    <div
        {@attach notificationLayer}
        class="inset-auto bottom-0 left-0 m-0 flex max-h-[25dvh] max-w-full min-w-0 shrink-0 flex-col items-center gap-2 overflow-y-auto border-0 bg-transparent px-3 py-2 {UI_LAYERS.notification}"
    >
        {#each alarms as alarm (alarm.timer.id)}
            <div
                class="rounded-block bg-danger-fill text-on-danger flex max-w-full shrink-0 items-start gap-2"
            >
                <div role="alert" class="min-w-0 flex-1">
                    <a
                        href={resolve("/timers")}
                        class="block cursor-pointer px-4 py-3 font-medium wrap-anywhere focus-visible:-outline-offset-2 focus-visible:outline-current"
                    >
                        {alarm.timer.name
                            ? `${alarm.timer.name} 完了`
                            : "タイマー完了"}
                    </a>
                </div>
                <IconButton
                    tone="inherit"
                    size="touch"
                    class="sticky top-0 mt-0.5 mr-2 shrink-0"
                    aria-label={alarm.timer.name
                        ? `タイマー完了の通知を閉じる: ${alarm.timer.name}`
                        : "タイマー完了の通知を閉じる"}
                    title="タイマー完了の通知を閉じる"
                    onclick={() => advance(alarm)}
                >
                    <Icon name="close" />
                </IconButton>
            </div>
        {/each}
    </div>
{/if}
