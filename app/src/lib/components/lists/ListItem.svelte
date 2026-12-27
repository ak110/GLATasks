<script lang="ts">
    import {
        menuDangerItemClass,
        menuItemClass,
    } from "#lib/components/ui/styles.ts";
    import ActionMenu from "#lib/components/ui/ActionMenu.svelte";

    import type { ListInfo } from "#lib/types.ts";

    interface Props {
        list: ListInfo;
        isSelected: boolean;
        isDragOver?: boolean;
        onSelect: (listId: number) => void;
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
        isDragOver = false,
        onSelect,
        onRename,
        onArchive,
        onUnarchive,
        onMerge,
        onDelete,
        onOpenSchedules,
    }: Props = $props();
</script>

<div
    class="flex items-center border-b {isSelected
        ? 'border-primary bg-primary-quiet'
        : 'border-line'} {isDragOver
        ? 'bg-primary-quiet ring-primary ring-2 ring-inset'
        : ''}"
    data-testid="list-item"
    data-task-drop-list-id={isSelected ? undefined : list.id}
    role="listitem"
>
    <button
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 truncate px-4 py-2.5 text-left focus-visible:-outline-offset-2"
        data-testid="list-select-btn"
        data-list-id={list.id}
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
    <ActionMenu
        wrapperClass="shrink-0"
        icon="menuVertical"
        size="touch"
        title="操作メニュー"
        label="「{list.title}」の操作メニュー"
        triggerTestId="list-menu-btn"
    >
        <button
            type="button"
            class={menuItemClass}
            onclick={() => onRename(list.id, list.title)}
        >
            名前変更
        </button>
        {#if list.status === "archived"}
            <button
                type="button"
                class={menuItemClass}
                onclick={() => onUnarchive(list.id)}
            >
                アーカイブ解除
            </button>
        {:else}
            <button
                type="button"
                class={menuItemClass}
                onclick={() => onArchive(list.id)}
            >
                アーカイブ
            </button>
        {/if}
        {#if list.status === "active"}
            <button
                type="button"
                class={menuDangerItemClass}
                onclick={() => onMerge(list.id)}
            >
                他のリストに統合
            </button>
        {/if}
        <button
            type="button"
            class={menuItemClass}
            data-testid="list-schedules-btn"
            onclick={() => onOpenSchedules(list.id)}
        >
            定期TODO
        </button>
        <hr class="border-line my-1" />
        <button
            type="button"
            class={menuDangerItemClass}
            data-testid="list-delete-btn"
            onclick={() => onDelete(list.id)}
        >
            削除
        </button>
    </ActionMenu>
</div>
