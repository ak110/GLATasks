<script lang="ts">
    import "../app.css";
    import type { Snippet } from "svelte";
    import { QueryClientProvider } from "@tanstack/svelte-query";
    import { queryClient } from "#lib/client/query-client.ts";
    import { onMount } from "svelte";
    import { setEncryptKey } from "#lib/client/trpc.ts";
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
        CONNECTIVITY_RECOVERED_EVENT,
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
    import ConnectivityRecoveryBanner from "#lib/components/ui/ConnectivityRecoveryBanner.svelte";
    import { UI_LAYERS } from "#lib/components/ui/styles.ts";
    import { beforeNavigate } from "$app/navigation";
    import { updated } from "$app/state";
    import type { LayoutData } from "./$types";

    interface Props {
        children: Snippet;
        data: LayoutData;
    }

    let { children, data }: Props = $props();

    let draftRestored = $state(false);
    let theme = $state<Theme>("system");

    beforeNavigate((nav) => {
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
    {#if data.logged_in}
        <TimerAlarmMonitor />
    {/if}
    <div class="flex h-screen flex-col bg-gray-50 dark:bg-gray-900">
        <div class="relative shrink-0 {UI_LAYERS.banner}">
            <UpdateBanner />
            <ConnectivityRecoveryBanner />
            {#if draftRestored}
                <p role="status">入力中の内容を復元しました。</p>
            {/if}
        </div>
        {@render children()}
    </div>
</QueryClientProvider>
