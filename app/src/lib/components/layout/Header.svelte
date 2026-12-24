<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { getContext, onMount } from "svelte";
    import { resolve } from "$app/paths";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import type { Theme } from "#lib/client/ui/theme.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import {
        menuFrameClass,
        menuItemClass,
        UI_LAYERS,
    } from "#lib/components/ui/styles.ts";

    let accountOpen = $state(false);
    let menuReady = $state(false);
    onMount(() => {
        menuReady = true;
    });

    const themeCtx = getContext<{
        readonly theme: Theme;
        changeTheme: () => void;
    }>("themeContext");

    const themeIcon = $derived(
        themeCtx?.theme === "light"
            ? "light"
            : themeCtx?.theme === "dark"
              ? "dark"
              : "system",
    );

    interface Props {
        page: (typeof navigationItems)[number]["key"] | "security";
        isLoading: boolean;
        showType?: "active" | "archived" | "all";
        onChangeShowType?: (type: "active" | "archived" | "all") => void;
        searchQuery?: string;
        onSearchChange?: (query: string) => void;
    }

    let {
        page,
        isLoading,
        showType,
        onChangeShowType,
        searchQuery,
        onSearchChange,
    }: Props = $props();

    const navigationItems = [
        {
            key: "tasks",
            path: "/",
            icon: "tasks",
            label: "タスク",
        },
        {
            key: "timers",
            path: "/timers",
            icon: "timer",
            label: "タイマー",
        },
        {
            key: "translate",
            path: "/translate",
            icon: "translate",
            label: "翻訳",
        },
        {
            key: "calories",
            path: "/calories",
            icon: "calories",
            label: "カロリー",
        },
    ] as const;
</script>

<header
    class="{UI_LAYERS.header} border-line bg-surface text-body flex min-h-12 shrink-0 flex-wrap items-center gap-x-0.5 gap-y-1 border-b px-1.5 py-1.5 sm:gap-x-2 sm:px-4"
>
    {#each navigationItems as item (item.key)}
        {#if item.key !== "tasks"}
            <span class="text-control" data-testid="header-nav-separator">
                |
            </span>
        {/if}
        {#if page === item.key}
            <span
                class="border-primary text-primary flex items-center gap-1.5 border-b-2 px-0.5 py-1 text-base font-medium sm:px-2"
                data-testid={"header-nav-" + item.key}
                aria-current="page"
                aria-label={item.label}
                title={item.label}
            >
                <Icon name={item.icon} /><span class="hidden sm:inline">
                    {item.label}
                </span>
            </span>
        {:else}
            <a
                href={resolve(item.path)}
                class="rounded-control text-sub hover:bg-hover hover:text-body focus-visible:outline-focus flex cursor-pointer items-center gap-1.5 border-b-2 border-transparent px-0.5 py-1 text-base font-medium focus-visible:outline-2 sm:px-2"
                data-testid={"header-nav-" + item.key}
                aria-label={item.label}
                title={item.label}
            >
                <Icon name={item.icon} /><span class="hidden sm:inline">
                    {item.label}
                </span>
            </a>
        {/if}
    {/each}
    <div class="relative flex size-4 shrink-0 items-center">
        <BusyIndicator busy={isLoading} label="読み込み中" />
    </div>
    <div
        class="ml-auto flex flex-wrap items-center justify-end gap-x-0.5 gap-y-1 sm:gap-2"
    >
        {#if page === "tasks" && onSearchChange}
            <input
                type="text"
                value={searchQuery ?? ""}
                oninput={(e) => onSearchChange(e.currentTarget.value)}
                placeholder="検索..."
                class="rounded-control border-control bg-surface text-body placeholder:text-hint focus-visible:outline-focus h-7.5 w-16 border px-2 py-0.5 text-base focus-visible:outline-2 focus-visible:-outline-offset-1 sm:w-28 sm:focus:w-40"
                data-testid="search-input"
            />
        {/if}
        {#if page === "tasks" && showType !== undefined && onChangeShowType}
            <select
                aria-label="表示範囲"
                value={showType}
                onchange={(e) =>
                    onChangeShowType(
                        e.currentTarget.value as "active" | "archived" | "all",
                    )}
                class="rounded-control border-control bg-surface text-body focus-visible:outline-focus field-sizing-content h-7.5 max-w-full cursor-pointer border px-1.5 py-0.5 text-base focus-visible:outline-2 focus-visible:outline-offset-2 sm:field-sizing-fixed"
            >
                <option value="active">表示中</option>
                <option value="archived">アーカイブ</option>
                <option value="all">すべて</option>
            </select>
        {/if}
        {#if themeCtx}
            <button
                onclick={themeCtx.changeTheme}
                class="rounded-control text-sub hover:bg-hover hover:text-body focus-visible:outline-focus flex cursor-pointer items-center gap-1.5 py-1 text-base font-medium focus-visible:outline-2 {page ===
                'tasks'
                    ? 'px-0.5 min-[390px]:px-2'
                    : 'px-2'}"
                title="テーマ切替"
                aria-label="テーマ切替"
                data-testid="theme-toggle"
            >
                <Icon name={themeIcon} />
            </button>
        {/if}
        <div
            class="relative"
            use:menuBehavior={{
                open: accountOpen,
                onClose: () => (accountOpen = false),
            }}
        >
            <button
                type="button"
                class="rounded-control text-sub hover:bg-hover hover:text-body focus-visible:outline-focus flex cursor-pointer items-center gap-1.5 py-1 text-base font-medium focus-visible:outline-2 {page ===
                'tasks'
                    ? 'px-0.5 min-[390px]:px-2'
                    : 'px-2'}"
                onclick={() => (accountOpen = !accountOpen)}
                disabled={!menuReady}
                data-testid="account-menu-toggle"
                aria-label="アカウント"
                title="アカウント"
            >
                <Icon name="account" /><span class="hidden sm:inline">
                    アカウント
                </span>
                <span class="hidden sm:inline">
                    <Icon name="expand" size="text" />
                </span>
            </button>
            {#if accountOpen}
                <div
                    class="{menuFrameClass} text-base"
                    data-menu-frame
                    role="menu"
                    data-testid="account-menu"
                    aria-label="アカウント"
                >
                    <a
                        href={resolve("/account/security")}
                        role="menuitem"
                        class={menuItemClass}
                        data-testid="security-link"
                        onclick={() => (accountOpen = false)}
                    >
                        アカウント設定
                    </a>
                    <form method="post" action="/auth/logout">
                        <button
                            type="submit"
                            role="menuitem"
                            class={menuItemClass}
                            data-testid="account-logout"
                        >
                            ログアウト
                        </button>
                    </form>
                </div>
            {/if}
        </div>
    </div>
</header>
