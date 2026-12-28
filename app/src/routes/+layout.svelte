<script lang="ts">
    import { UI_LAYERS, leadTextClass } from "#lib/components/ui/styles.ts";
    import "../app.css";
    import type { Snippet } from "svelte";
    import { QueryClientProvider } from "@tanstack/svelte-query";
    import { queryClient } from "#lib/client/query-client.ts";
    import { subscribeHiddenQueries } from "#lib/client/query-sync.ts";
    import { onMount } from "svelte";
    import { setEncryptKey, setPageUser } from "#lib/client/trpc.ts";
    import { setContext } from "svelte";
    import {
        getStoredTheme,
        setTheme,
        applyTheme,
        cycleTheme,
        type Theme,
    } from "#lib/client/ui/theme.ts";
    import {
        connect,
        disconnect,
        checkConnection,
        forceReconnect,
    } from "#lib/client/sse/sse-client.ts";
    import {
        checkConnectivity,
        CONNECTIVITY_RECOVERED_EVENT,
        isDisconnected,
        startConnectivityWatch,
        stopConnectivityWatch,
    } from "#lib/client/sse/connection-recovery.svelte.ts";
    import { tryAutoAddPasskey } from "#lib/client/passkey-auto-add.ts";
    import TimerAlarmMonitor from "#lib/components/timers/TimerAlarmMonitor.svelte";
    import Toast from "#lib/components/ui/Toast.svelte";
    import UpdateBanner from "#lib/components/ui/UpdateBanner.svelte";
    import {
        startDraftRecovery,
        startEditedFieldTracking,
    } from "#lib/client/ui/user-busy.ts";
    import { setDraftUser } from "#lib/client/ui/drafts.svelte.ts";
    import { startOutbox } from "#lib/client/outbox/index.ts";
    import UnsentFailures from "#lib/components/ui/UnsentFailures.svelte";
    import ConnectivityRecoveryBanner from "#lib/components/ui/ConnectivityRecoveryBanner.svelte";
    import { beforeNavigate, goto } from "$app/navigation";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { updated } from "$app/state";
    import type { LayoutData } from "./$types";

    interface Props {
        children: Snippet;
        data: LayoutData;
    }

    let { children, data }: Props = $props();

    let draftRestored = $state(false);
    let theme = $state<Theme>("system");

    let checkedUrl: string | undefined;

    async function leaveIfConnected(url: string) {
        if ((await checkConnectivity()) !== "healthy") {
            showErrorToast(
                "接続できないため、別の画面へ移れません。接続が回復してから開いてください",
            );
            return;
        }
        checkedUrl = url;
        try {
            // eslint-disable-next-line svelte/no-navigation-without-resolve -- 取り消した遷移の解決済みのURLへ進む
            await goto(url);
        } finally {
            checkedUrl = undefined;
        }
    }

    beforeNavigate((nav) => {
        // pyfltr: allow-comment — 画面の移動にはサーバーの応答が要る。つながらない間に進むと、記録を受け付けている今の画面を失う。
        if (
            data.logged_in &&
            nav.to?.url &&
            !nav.willUnload &&
            nav.from?.url.pathname !== nav.to.url.pathname &&
            nav.to.url.href !== checkedUrl &&
            isDisconnected()
        ) {
            nav.cancel();
            void leaveIfConnected(nav.to.url.href);
            return;
        }
        if (
            updated.current &&
            nav.to?.url &&
            !nav.willUnload &&
            !(
                nav.shallow &&
                nav.type === "goto" &&
                nav.from?.url.pathname === nav.to.url.pathname
            )
        ) {
            nav.cancel();
            // eslint-disable-next-line no-restricted-syntax -- 新しいバージョンを検知した後は、利用者の操作による遷移を完全な遷移へ切り替える。遷移しない場合も通信断なら画面を取得できない
            location.href = nav.to.url.href;
        }
    });

    $effect(() => {
        if (data.encrypt_key) {
            setEncryptKey(data.encrypt_key);
        }
    });

    const userId = $derived(data.recovery_user_id);
    let cachedUserId: number | undefined;
    $effect.pre(() => {
        if (cachedUserId !== undefined && cachedUserId !== userId) {
            queryClient.clear();
        }
        cachedUserId = userId;
    });
    $effect(() => {
        setPageUser(userId ?? null);
        if (userId !== undefined) return startOutbox(userId);
    });

    // pyfltr: allow-comment — 子の画面が書きかけを読む前に、利用者を決める。
    $effect.pre(() => setDraftUser(data.recovery_user_id));

    onMount(() => {
        function hideBeforeHistoryCache(event: PageTransitionEvent) {
            if (event.persisted && data.logged_in) document.body.hidden = true;
        }
        function reloadFromHistoryCache(event: PageTransitionEvent) {
            if (event.persisted && data.logged_in) {
                // eslint-disable-next-line no-restricted-syntax -- 履歴復元時は通信断でも古い認証済み画面を出さず、再読み込み先の認証判断またはオフライン画面を使う
                location.reload();
            }
        }
        window.addEventListener("pagehide", hideBeforeHistoryCache);
        window.addEventListener("pageshow", reloadFromHistoryCache);

        void tryAutoAddPasskey();
        let visibilityHandler: (() => void) | null = null;
        let unsubscribeHiddenQueries: (() => void) | undefined;
        const stopEditedFieldTracking = startEditedFieldTracking();
        let draftNoticeTimer: ReturnType<typeof setTimeout> | undefined;
        const stopDraftRecovery = startDraftRecovery(
            () => data.recovery_user_id,
            () => {
                draftRestored = true;
                clearTimeout(draftNoticeTimer);
                draftNoticeTimer = setTimeout(
                    () => (draftRestored = false),
                    5000,
                );
            },
        );
        if (data.logged_in) {
            unsubscribeHiddenQueries = subscribeHiddenQueries(queryClient);
            connect(queryClient);
            startConnectivityWatch();
            visibilityHandler = () => {
                if (document.visibilityState === "visible") {
                    checkConnection();
                }
            };
            document.addEventListener("visibilitychange", visibilityHandler);
            window.addEventListener(
                CONNECTIVITY_RECOVERED_EVENT,
                forceReconnect,
            );
        }

        theme = getStoredTheme();
        applyTheme(theme);

        const mq = matchMedia("(prefers-color-scheme:dark)");
        const handler = () => {
            if (theme === "system") applyTheme("system");
        };
        mq.addEventListener("change", handler);

        if ("serviceWorker" in navigator) {
            navigator.serviceWorker
                .register("/sw.js")
                .then((r) =>
                    console.log(
                        "ServiceWorker registration successful with scope:",
                        r.scope,
                    ),
                )
                .catch(() =>
                    console.warn(
                        "ServiceWorker registration failed: オフライン時の代替画面が使えません。オンラインでの利用は続けられます。オフライン画面が必要ならページを再読み込みしてください",
                    ),
                );
        }

        return () => {
            window.removeEventListener("pagehide", hideBeforeHistoryCache);
            window.removeEventListener("pageshow", reloadFromHistoryCache);
            mq.removeEventListener("change", handler);
            if (visibilityHandler) {
                document.removeEventListener(
                    "visibilitychange",
                    visibilityHandler,
                );
            }
            window.removeEventListener(
                CONNECTIVITY_RECOVERED_EVENT,
                forceReconnect,
            );
            stopConnectivityWatch();
            unsubscribeHiddenQueries?.();
            disconnect();
            stopEditedFieldTracking();
            stopDraftRecovery();
            clearTimeout(draftNoticeTimer);
        };
    });

    function handleChangeTheme() {
        theme = cycleTheme(theme);
        setTheme(theme);
    }

    setContext("themeContext", {
        get theme() {
            return theme;
        },
        changeTheme: handleChangeTheme,
    });
</script>

<QueryClientProvider client={queryClient}>
    <Toast />
    <div class="bg-page flex h-screen flex-col">
        <div class="relative shrink-0 {UI_LAYERS.banner}">
            <UpdateBanner />
            <ConnectivityRecoveryBanner />
            <UnsentFailures />
            {#if draftRestored}
                <p role="status" class="px-4 py-2 text-center {leadTextClass}">
                    入力中の内容を復元しました。
                </p>
            {/if}
        </div>
        {@render children()}
        {#if data.logged_in}
            {#key userId}
                <TimerAlarmMonitor />
            {/key}
        {/if}
    </div>
</QueryClientProvider>
