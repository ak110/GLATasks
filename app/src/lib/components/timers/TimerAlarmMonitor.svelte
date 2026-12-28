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
        runNumber: TimerInfo["runNumber"];
        timerName: TimerInfo["name"];
        startedAt: string | null;
    } & (
        | { kind: "reserved"; timeout: ReturnType<typeof setTimeout> }
        | { kind: "checking"; serverTime: string }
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
    const latestList = $derived(timersQuery.data);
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
        notification.onclick = () => {
            window.focus();
            // eslint-disable-next-line no-restricted-syntax -- 利用者が通知を押して起こる遷移で、自動処理が表示中の画面を捨てるものではない
            window.location.href = resolve("/timers");
            notification.close();
        };
    }

    function handleAlarm(timer: TimerInfo, checking?: AlarmRun) {
        if (checking && !isCurrent(checking)) return;
        const run: AlarmRun = {
            timerId: timer.id,
            runNumber: timer.runNumber,
            startedAt: checking?.startedAt ?? timer.startedAt,
            timerName: timer.name,
            kind: "notifying",
        };
        if (checking) replaceRun(checking, run);
        else runs = [...runs, run];

        void import("#lib/client/timers/beep.ts").then((m) => {
            if (!isCurrent(run)) return;
            m.stopLoopBeep(run.timerId);
            m.startLoopBeep(run.timerId, timer.ringSeconds);
        });
        showNotification(run);

        if (!checking) return;
        void trpc.timers.stop
            .mutate({
                timerId: run.timerId,
                startedAt: run.startedAt,
                runNumber: run.runNumber,
            })
            .then(() =>
                queryClient.invalidateQueries({ queryKey: queryKeys.timers }),
            )
            .catch(() => {});
    }

    $effect(() => {
        void localOffset;
        const list = latestList;
        const updatedAt = timersUpdatedAt;
        if (!list) return;
        untrack(() => syncRuns(list.timers, list.serverTime, updatedAt));
    });

    function syncRuns(
        timers: TimerInfo[],
        serverTime: string,
        updatedAt: number,
    ) {
        for (const run of runs) {
            const timer = timers.find((timer) => timer.id === run.timerId);
            if (timer && timer.runNumber < run.runNumber) continue;
            const keep =
                timer &&
                timer.runNumber === run.runNumber &&
                (timer.running
                    ? timer.startedAt === run.startedAt
                    : timer.expired);
            if (!keep) {
                replaceRun(run);
                stopLoopBeepFor(run.timerId);
                continue;
            }
            if (run.kind !== "reserved" && run.kind !== "checking") continue;
            if (timer.expired) {
                handleAlarm(timer, run);
            } else if (run.kind === "reserved") {
                replaceRun(run);
            } else if (serverTime !== run.serverTime) {
                if (calcRemainingMs(timer) > 0) replaceRun(run);
                else handleAlarm(timer, run);
            }
        }

        const dataAge = Date.now() - (updatedAt ?? 0);
        if (dataAge > 5 * 60 * 1000) return;

        for (const timer of timers) {
            if (runs.some((run) => run.timerId === timer.id)) continue;
            if (timer.running)
                runs = [...runs, reserveAlarm(timer, serverTime)];
            else if (timer.expired && timer.startedHere) handleAlarm(timer);
        }
    }

    function reserveAlarm(timer: TimerInfo, serverTime: string): AlarmRun {
        const run: AlarmRun = {
            timerId: timer.id,
            runNumber: timer.runNumber,
            timerName: timer.name,
            startedAt: timer.startedAt,
            kind: "reserved",
            timeout: setTimeout(() => {
                if (!isCurrent(run)) return;
                replaceRun(run, { ...run, kind: "checking", serverTime });
                void queryClient.refetchQueries({ queryKey: queryKeys.timers });
            }, calcRemainingMs(timer)),
        };
        return run;
    }
</script>

{#if alarms.length > 0}
    <div
        {@attach notificationLayer}
        class="inset-auto bottom-0 left-0 m-0 flex max-h-[25dvh] max-w-full min-w-0 shrink-0 flex-col items-center gap-2 overflow-y-auto border-0 bg-transparent px-3 py-2 {UI_LAYERS.notification}"
    >
        {#each alarms as alarm (alarm.timerId)}
            <div
                class="rounded-block bg-danger-fill text-on-danger flex max-w-full shrink-0 items-start gap-2"
            >
                <div role="alert" class="min-w-0 flex-1">
                    <a
                        href={resolve("/timers")}
                        class="block cursor-pointer px-4 py-3 font-medium wrap-anywhere focus-visible:-outline-offset-2"
                    >
                        {alarm.timerName
                            ? `${alarm.timerName} 完了`
                            : "タイマー完了"}
                    </a>
                </div>
                <IconButton
                    tone="inherit"
                    size="touch"
                    class="sticky top-0 mt-0.5 mr-2 shrink-0"
                    aria-label={alarm.timerName
                        ? `タイマー完了の通知を閉じる: ${alarm.timerName}`
                        : "タイマー完了の通知を閉じる"}
                    title="タイマー完了の通知を閉じる"
                    onclick={() => dismissAlarm(alarm)}
                >
                    <Icon name="close" />
                </IconButton>
            </div>
        {/each}
    </div>
{/if}
