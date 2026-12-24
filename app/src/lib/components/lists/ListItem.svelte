<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        menuDangerItemClass,
        menuFrameClass,
        menuItemClass,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import { menuBehavior } from "#lib/actions/menu.ts";

    import type { ListInfo } from "#lib/types.ts";

    interface Props {
        list: ListInfo;
        isSelected: boolean;
        openMenuId: number | null;
        isDragOver?: boolean;
        onSelect: (listId: number) => void;
        onToggleMenu: (listId: number) => void;
        onRename: (listId: number, currentTitle: string) => void;
        onArchive: (listId: number) => void;
        onUnarchive: (listId: number) => void;
        onMerge: (listId: number) => void;
        onDelete: (listId: number) => void;
        onOpenSchedules: (listId: number) => void;
    }

    let {
        list,
        isSelected,
        openMenuId,
        isDragOver = false,
        onSelect,
        onToggleMenu,
        onRename,
        onArchive,
        onUnarchive,
        onMerge,
        onDelete,
        onOpenSchedules,
    }: Props = $props();
</script>

<div
    class="group border-line flex items-center border-b {isSelected
        ? 'bg-primary-quiet'
        : ''} {isDragOver
        ? 'bg-primary-quiet ring-primary ring-2 ring-inset'
        : ''}"
    data-testid="list-item"
    data-task-drop-list-id={isSelected ? undefined : list.id}
    role="listitem"
>
    <button
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 truncate px-4 py-2.5 text-left"
        class:font-medium={isSelected}
        data-testid="list-select-btn"
        onclick={() => onSelect(list.id)}
    >
        <span class="min-w-0 flex-1 truncate">{list.title}</span>
        {#if list.todoCount > 0}
            <span
                class="bg-danger-fill text-on-danger inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-sm"
                data-testid="todo-badge"
            >
                {list.todoCount}
            </span>
        {/if}
    </button>
    <div
        class="relative flex-shrink-0"
        use:menuBehavior={{
            open: openMenuId === list.id,
            onClose: () => onToggleMenu(list.id),
        }}
    >
        <IconButton
            size="touch"
            class="sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
            onclick={(e) => {
                e.stopPropagation();
                onToggleMenu(list.id);
            }}
            title="操作メニュー"
            aria-label="操作メニュー"
            data-testid="list-menu-btn"
        >
            <Icon name="menuVertical" />
        </IconButton>
        {#if openMenuId === list.id}
            <div class={menuFrameClass} data-menu-frame>
                <button
                    class={menuItemClass}
                    onclick={() => {
                        onRename(list.id, list.title);
                        onToggleMenu(list.id);
                    }}
                >
                    名前変更
                </button>
                {#if list.status === "archived"}
                    <button
                        class={menuItemClass}
                        onclick={() => {
                            onUnarchive(list.id);
                            onToggleMenu(list.id);
                        }}
                    >
                        アーカイブ解除
                    </button>
                {:else}
                    <button
                        class={menuItemClass}
                        onclick={() => {
                            onArchive(list.id);
                            onToggleMenu(list.id);
                        }}
                    >
                        アーカイブ
                    </button>
                {/if}
                {#if list.status === "active"}
                    <button
                        class={menuItemClass}
                        onclick={() => {
                            onMerge(list.id);
                            onToggleMenu(list.id);
                        }}
                    >
                        他のリストに統合
                    </button>
                {/if}
                <button
                    class={menuItemClass}
                    data-testid="list-schedules-btn"
                    onclick={() => {
                        onOpenSchedules(list.id);
                        onToggleMenu(list.id);
                    }}
                >
                    定期TODO
                </button>
                <hr class="border-line my-1" />
                <button
                    class={menuDangerItemClass}
                    data-testid="list-delete-btn"
                    onclick={() => {
                        onDelete(list.id);
                        onToggleMenu(list.id);
                    }}
                >
                    削除
                </button>
            </div>
        {/if}
    </div>
</div>
