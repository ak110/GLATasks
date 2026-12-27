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
    import { trpc, type RouterOutputs } from "#lib/client/trpc.ts";
    import {
        getServerOffset,
        onOffsetChange,
    } from "#lib/client/timers/time-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import { subscribeOnMount } from "#lib/client/sse/sse-subscribe.ts";
    import type { TimerInfo } from "#lib/types.ts";
    import { calcTimerRemainingMs } from "#lib/timer-utils.ts";
    import { onMount, onDestroy, untrack } from "svelte";
    import { resolve } from "$app/paths";

    type AlarmRun = {
        timerId: TimerInfo["id"];
        timerName: TimerInfo["name"];
        startedAt: string | null;
    } & (
        | { kind: "reserved"; timeout: ReturnType<typeof setTimeout> }
        | { kind: "checking" }
        | { kind: "notifying" }
        | { kind: "dismissed" }
    );

    const queryClient = useQueryClient();

    let localOffset = $state(getServerOffset());

    let runs = $state.raw<AlarmRun[]>([]);
    const alarms = $derived(runs.filter((run) => run.kind === "notifying"));
    let disposed = false;

    function isCurrent(run: AlarmRun) {
        return !disposed && runs.includes(run);
    }

    function replaceRun(run: AlarmRun, next?: AlarmRun) {
        if (run.kind === "reserved") clearTimeout(run.timeout);
        runs = runs.flatMap((current) =>
            current === run ? (next ? [next] : []) : [current],
        );
    }

    onDestroy(() => {
        disposed = true;
        for (const run of runs) {
            if (run.kind === "reserved") clearTimeout(run.timeout);
            stopLoopBeepFor(run.timerId);
        }
        runs = [];
    });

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

    function stopLoopBeepFor(timerId: number) {
        void import("#lib/client/timers/beep.ts").then((m) => {
            if (
                !runs.some(
                    (run) =>
                        run.timerId === timerId && run.kind === "notifying",
                )
            )
                m.stopLoopBeep(timerId);
        });
    }

    function dismissAlarm(run: AlarmRun) {
        if (!isCurrent(run)) return;
        replaceRun(run, { ...run, kind: "dismissed" });
        stopLoopBeepFor(run.timerId);
    }

    const timersQuery = createQuery(() => ({
        ...timersOptions(),
        refetchInterval: 60 * 1000,
    }));
    // pyfltr: allow-comment — 満了の確認を予約する副作用を、取得の開始や失敗では動かさず、値が変わった時だけ動かす。
    const latestTimers = $derived(timersQuery.data?.timers);
    const timersUpdatedAt = $derived(timersQuery.dataUpdatedAt);

    function calcRemainingMs(timer: TimerInfo): number {
        return calcTimerRemainingMs(timer, localOffset);
    }

    function showNotification({ timerId, timerName }: AlarmRun) {
        if (
            typeof Notification === "undefined" ||
            Notification.permission !== "granted"
        ) {
            return;
        }
        const title = timerName ? `${timerName} 完了` : "タイマー完了";
        const notification = new Notification(title, {
            tag: `timer-${timerId}`,
        });
        notification.onclick = () => {
            window.focus();
            // eslint-disable-next-line no-restricted-syntax -- 利用者が通知を押して起こる遷移で、自動処理が表示中の画面を捨てるものではない
            window.location.href = resolve("/timers");
            notification.close();
        };
    }

    async function checkAndAlarm(reserved: AlarmRun) {
        if (!isCurrent(reserved)) return;
        const run: AlarmRun = { ...reserved, kind: "checking" };
        replaceRun(reserved, run);
        try {
            await queryClient.refetchQueries(
                { queryKey: queryKeys.timers },
                { throwOnError: true },
            );
        } catch {
            if (isCurrent(run)) replaceRun(run);
            return;
        }
        if (!isCurrent(run)) return;
        const data = queryClient.getQueryData<RouterOutputs["timers"]["list"]>(
            queryKeys.timers,
        );
        const timer = data?.timers?.find((t) => t.id === run.timerId);
        if (!timer) {
            replaceRun(run);
            return;
        }
        if (timer.running && timer.startedAt === run.startedAt) {
            const remainingMs = calcRemainingMs(timer);
            if (remainingMs > 0) {
                replaceRun(run, reserveAlarm(timer, remainingMs));
                return;
            }
        } else if (timer.running || !timer.expired) {
            replaceRun(run);
            return;
        }
        handleAlarm(run, timer.ringSeconds);
    }

    function handleAlarm(checking: AlarmRun, ringSeconds: number) {
        if (!isCurrent(checking)) return;
        const run: AlarmRun = { ...checking, kind: "notifying" };
        replaceRun(checking, run);

        void import("#lib/client/timers/beep.ts").then((m) => {
            if (isCurrent(run)) m.startLoopBeep(run.timerId, ringSeconds);
        });
        showNotification(run);

        void trpc.timers.stop
            .mutate({ timerId: run.timerId, startedAt: run.startedAt })
            .then(() =>
                queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
            )
            .catch(() => {});
    }

    $effect(() => {
        void localOffset;
        const timers = latestTimers;
        const updatedAt = timersUpdatedAt;
        if (!timers) return;
        untrack(() => syncRuns(timers, updatedAt));
    });

    function syncRuns(timers: TimerInfo[], updatedAt: number) {
        for (const run of runs) {
            const timer = timers.find((timer) => timer.id === run.timerId);
            const keep =
                timer &&
                (timer.running
                    ? timer.startedAt === run.startedAt
                    : timer.expired);
            if (!keep) {
                replaceRun(run);
                stopLoopBeepFor(run.timerId);
            } else if (run.kind === "reserved" && timer.running) {
                replaceRun(run);
            }
        }

        const dataAge = Date.now() - (updatedAt ?? 0);
        if (dataAge > 5 * 60 * 1000) return;

        const runningTimers = timers.filter((t) => t.running);

        for (const timer of runningTimers) {
            if (
                runs.some(
                    (run) =>
                        run.timerId === timer.id &&
                        run.startedAt === timer.startedAt,
                )
            )
                continue;

            runs = [...runs, reserveAlarm(timer, calcRemainingMs(timer))];
        }
    }

    function reserveAlarm(timer: TimerInfo, remainingMs: number): AlarmRun {
        const run: AlarmRun = {
            timerId: timer.id,
            timerName: timer.name,
            startedAt: timer.startedAt,
            kind: "reserved",
            timeout: setTimeout(
                () => {
                    void checkAndAlarm(run);
                },
                Math.max(0, remainingMs),
            ),
        };
        return run;
    }
</script>

{#if alarms.length > 0}
    <div
        popover="manual"
        {@attach notificationLayer}
        class="fixed inset-auto top-14 right-4 m-0 flex flex-col gap-2 overflow-visible border-0 bg-transparent p-0 {UI_LAYERS.notification}"
    >
        {#each alarms as alarm (alarm.timerId)}
            <div
                class="rounded-block bg-danger-fill text-on-danger shadow-overlay flex items-center gap-2"
            >
                <a
                    href={resolve("/timers")}
                    class="cursor-pointer px-4 py-3 font-medium"
                >
                    {alarm.timerName
                        ? `${alarm.timerName} 完了`
                        : "タイマー完了"}
                </a>
                <IconButton
                    tone="inherit"
                    class="mr-2"
                    aria-label="タイマー完了の通知を閉じる"
                    title="タイマー完了の通知を閉じる"
                    onclick={() => dismissAlarm(alarm)}
                >
                    <Icon name="close" />
                </IconButton>
            </div>
        {/each}
    </div>
{/if}
