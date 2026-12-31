<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { onMount } from "svelte";
    import { resolve } from "$app/paths";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import ActionMenu from "#lib/components/ui/ActionMenu.svelte";
    import { menuItemClass, UI_LAYERS } from "#lib/components/ui/styles.ts";

    let loggingOut = $state(false);
    let menuReady = $state(false);
    onMount(() => {
        menuReady = true;
        const reset = () => {
            loggingOut = false;
        };
        window.addEventListener("pageshow", reset);
        window.navigation?.addEventListener("navigateerror", reset);
        return () => {
            window.removeEventListener("pageshow", reset);
            window.navigation?.removeEventListener("navigateerror", reset);
        };
    });

    const taskButtonPadding = "px-0.5 min-[390px]:px-2";

    interface Props {
        page: (typeof navigationItems)[number]["key"] | "security";
        isLoading: boolean;
        showType?: "active" | "archived" | "all";
        onChangeShowType?: (type: "active" | "archived" | "all") => void;
        searchQuery?: string;
        onClearSearch?: () => void;
        onSearchChange?: (query: string) => void;
    }

    let {
        page,
        isLoading,
        showType,
        onChangeShowType,
        searchQuery,
        onSearchChange,
        onClearSearch,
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
    class="{UI_LAYERS.header} border-line bg-surface text-body flex min-h-12 shrink-0 flex-wrap items-center gap-x-0.5 gap-y-1 border-b px-1.5 py-1.5 sm:gap-x-1 sm:px-4 md:gap-x-2"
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
                aria-label="タスクを検索"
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
        {#if page === "tasks" && onClearSearch}
            <button
                type="button"
                onclick={onClearSearch}
                class="rounded-control text-sub hover:bg-hover hover:text-body focus-visible:outline-focus flex cursor-pointer items-center py-1 focus-visible:outline-2 {taskButtonPadding}"
                title="検索条件をクリア"
                aria-label="検索条件をクリア"
                data-testid="search-clear"
            >
                <Icon name="close" />
            </button>
        {/if}
        <ActionMenu
            menuTestId="account-menu"
            menuLabel="アカウント"
            menuClass="text-base"
        >
            {#snippet trigger({ menuId, open, anchorStyle, onClick })}
                <button
                    type="button"
                    class="rounded-control text-sub hover:bg-hover hover:text-body focus-visible:outline-focus flex cursor-pointer items-center gap-1.5 py-1 text-base font-medium focus-visible:outline-2 {page ===
                    'tasks'
                        ? taskButtonPadding
                        : 'px-2'}"
                    popovertarget={menuId}
                    style={anchorStyle}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onclick={onClick}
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
            {/snippet}
            <a
                href={resolve("/account/security")}
                role="menuitem"
                class={menuItemClass}
                data-testid="security-link"
            >
                設定
            </a>
            <form
                method="post"
                action="/auth/logout"
                onsubmit={(e) => {
                    if (loggingOut) e.preventDefault();
                    else loggingOut = true;
                }}
            >
                <button
                    type="submit"
                    role="menuitem"
                    class="{menuItemClass} aria-disabled:text-hint aria-disabled:cursor-not-allowed"
                    aria-disabled={loggingOut || undefined}
                    data-testid="account-logout"
                >
                    <span class="inline-block min-w-[6em]">
                        {loggingOut ? "ログアウト中" : "ログアウト"}
                    </span>
                </button>
            </form>
        </ActionMenu>
    </div>
</header>
