<script lang="ts">
    import { flushSync, tick, type Snippet } from "svelte";
    import Icon from "./Icon.svelte";
    import IconButton from "./IconButton.svelte";
    import type { IconName } from "./icons.ts";
    import { menuFrameClass } from "./styles.ts";
    import { computeFallbackMenuPosition } from "./menu-position.ts";

    interface ActionMenuTriggerProps {
        menuId: string;
        open: boolean;
        anchorStyle: string;
        onClick: (event: MouseEvent) => void;
    }

    interface Props {
        icon?: IconName;
        size?: "md" | "touch";
        label?: string;
        title?: string;
        describedBy?: string;
        triggerClass?: string;
        triggerTestId?: string;
        trigger?: Snippet<[ActionMenuTriggerProps]>;
        menuTestId?: string;
        menuLabel?: string;
        menuClass?: string;
        wrapperClass?: string;
        children: Snippet;
    }

    let {
        icon = "menu",
        size = "md",
        label = "操作",
        title = "操作",
        describedBy,
        triggerClass = "",
        triggerTestId,
        trigger,
        menuTestId,
        menuLabel,
        menuClass = "",
        wrapperClass = "",
        children,
    }: Props = $props();

    const uid = $props.id();
    const menuId = `action-menu-${uid}`;
    const anchorName = `--action-menu-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const anchorStyle = `anchor-name: ${anchorName};`;
    const menuAnchorStyle = `position-anchor: ${anchorName};`;

    let rootEl = $state<HTMLDivElement>();
    let menuEl = $state<HTMLDivElement>();
    let open = $state(false);
    let fallbackStyle = $state("");

    const supportsPopover =
        typeof HTMLElement !== "undefined" &&
        "showPopover" in HTMLElement.prototype;

    function supportsAnchorPositioning(): boolean {
        return (
            typeof CSS !== "undefined" &&
            typeof CSS.supports === "function" &&
            CSS.supports("position-area: block-end")
        );
    }

    function triggerButton(): HTMLButtonElement | null {
        return rootEl?.querySelector<HTMLButtonElement>("button") ?? null;
    }

    function close(): void {
        if (!open) return;
        if (supportsPopover && menuEl?.matches(":popover-open")) {
            menuEl.hidePopover();
        } else {
            open = false;
        }
    }

    function handleTriggerClick(event: MouseEvent): void {
        event.stopPropagation();
        const willOpen = supportsPopover
            ? !menuEl?.matches(":popover-open")
            : !open;
        flushSync(() => {
            open = willOpen;
        });
        if (!supportsPopover) {
            if (open) applyFallbackPosition();
            else fallbackStyle = "";
        }
    }

    function applyFallbackPosition(): void {
        if ((supportsPopover && supportsAnchorPositioning()) || !menuEl) {
            fallbackStyle = "";
            return;
        }
        const button = triggerButton();
        if (!button) return;
        const { left, top } = computeFallbackMenuPosition(
            button.getBoundingClientRect(),
            menuEl.getBoundingClientRect(),
            { width: window.innerWidth, height: window.innerHeight },
        );
        const fixed = supportsPopover
            ? ""
            : "position: fixed; inset: auto; margin: 0; z-index: 60; ";
        fallbackStyle = `${fixed}left: ${left}px; top: ${top}px;`;
    }

    function handleToggle(event: ToggleEvent): void {
        open = event.newState === "open";
        if (open) {
            void tick().then(applyFallbackPosition);
        } else {
            fallbackStyle = "";
        }
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (!open) return;
        if (event.key === "Escape") {
            event.stopPropagation();
            return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            return;
        }
        const items = [
            ...(menuEl?.querySelectorAll<HTMLElement>(
                "button:not(:disabled), a[href]",
            ) ?? []),
        ];
        if (items.length === 0) return;
        const current = items.indexOf(document.activeElement as HTMLElement);
        const next =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (current +
                        (event.key === "ArrowUp" ? -1 : 1) +
                        items.length) %
                    items.length;
        event.preventDefault();
        items[next].focus();
    }

    // pyfltr: allow-comment — 項目から開いたダイアログが、閉じた後に戻るフォーカスの起点をここにする。
    function handleMenuClickCapture(event: MouseEvent): void {
        const item =
            event.target instanceof Element
                ? event.target.closest("button:not(:disabled), a[href]")
                : null;
        if (item && menuEl?.contains(item)) {
            triggerButton()?.focus({ preventScroll: true });
        }
    }

    function handleMenuClick(event: MouseEvent): void {
        const item =
            event.target instanceof Element
                ? event.target.closest("button:not(:disabled), a[href]")
                : null;
        if (item instanceof HTMLButtonElement && item.type === "submit") return;
        if (item && menuEl?.contains(item)) {
            close();
        }
    }

    $effect(() => {
        if (!open || !menuEl) return;
        for (const item of menuEl.querySelectorAll("button, a[href]")) {
            if (!item.hasAttribute("role")) {
                item.setAttribute("role", "menuitem");
            }
        }
    });

    // pyfltr: allow-comment — Popover API 未実装環境（DOM テストなど）だけで外側クリックと Escape を補う。
    $effect(() => {
        if (supportsPopover || !open) return;
        const onMouseDown = (event: MouseEvent) => {
            if (event.target instanceof Node && !rootEl?.contains(event.target))
                open = false;
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            open = false;
            triggerButton()?.focus();
        };
        document.addEventListener("mousedown", onMouseDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onMouseDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    bind:this={rootEl}
    class="inline-block {wrapperClass}"
    onkeydown={handleKeydown}
>
    {#if trigger}
        {@render trigger({
            menuId,
            open,
            anchorStyle,
            onClick: handleTriggerClick,
        })}
    {:else}
        <IconButton
            {size}
            class={triggerClass}
            popovertarget={menuId}
            style={anchorStyle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={label}
            aria-describedby={describedBy}
            {title}
            data-testid={triggerTestId}
            onclick={handleTriggerClick}
        >
            <Icon name={icon} />
        </IconButton>
    {/if}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
        bind:this={menuEl}
        id={menuId}
        popover="auto"
        hidden={supportsPopover ? undefined : !open}
        role="menu"
        tabindex="-1"
        aria-label={menuLabel}
        data-menu-frame
        data-testid={open ? menuTestId : undefined}
        style="{menuAnchorStyle} {fallbackStyle}"
        class="{menuFrameClass} {menuClass}"
        ontoggle={handleToggle}
        onclickcapture={handleMenuClickCapture}
        onclick={handleMenuClick}
    >
        {#if open}
            {@render children()}
        {/if}
    </div>
</div>
