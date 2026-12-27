<script lang="ts">
    import {
        emptyTextClass,
        errorTextClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import type { Snippet } from "svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import type { ListInfo } from "#lib/types.ts";
    import ListItem from "./ListItem.svelte";

    interface Props {
        lists: ListInfo[];
        selectedListId: number | null;
        isLoading: boolean;
        failure?: Snippet;
        mobileView: "lists" | "tasks";
        openMenuId: number | null;
        addListTitle: string;
        dragOverListId?: number | null;
        onSelect: (listId: number) => void;
        onToggleMenu: (listId: number) => void;
        onRename: (listId: number, currentTitle: string) => void;
        onArchive: (listId: number) => void;
        onUnarchive: (listId: number) => void;
        onMerge: (listId: number) => void;
        onDelete: (listId: number) => void;
        onOpenSchedules: (listId: number) => void;
        onAddList: (title: string) => Promise<void>;
    }

    let {
        lists,
        selectedListId,
        isLoading,
        failure,
        mobileView,
        openMenuId,
        addListTitle = $bindable(),
        dragOverListId = null,
        onSelect,
        onToggleMenu,
        onRename,
        onArchive,
        onUnarchive,
        onMerge,
        onDelete,
        onOpenSchedules,
        onAddList,
    }: Props = $props();

    let addError = $state("");
    let addInputEl = $state<HTMLInputElement>();

    let adding = $state(false);
    async function handleAddList(e: Event) {
        e.preventDefault();
        if (adding) return;
        const title = addListTitle.trim();
        if (!title) {
            addError = "リスト名を入力してください。";
            addInputEl?.focus();
            return;
        }
        adding = true;
        try {
            await onAddList(title);
        } finally {
            adding = false;
        }
    }
</script>

<aside
    tabindex="-1"
    data-retry-focus
    class="border-line bg-surface flex-col border-r sm:flex sm:w-56 sm:shrink-0"
    data-list-pane={mobileView === "lists" ? "" : undefined}
    class:flex={mobileView === "lists"}
    class:w-full={mobileView === "lists"}
    class:hidden={mobileView !== "lists"}
>
    <div class="flex-1 overflow-y-auto">
        {#if lists.length > 0}
            <div role="list">
                {#each lists as list (list.id)}
                    <ListItem
                        {list}
                        isSelected={selectedListId === list.id}
                        {openMenuId}
                        isDragOver={dragOverListId === list.id}
                        {onSelect}
                        {onToggleMenu}
                        {onRename}
                        {onArchive}
                        {onUnarchive}
                        {onMerge}
                        {onDelete}
                        {onOpenSchedules}
                    />
                {/each}
            </div>
        {/if}
        {#if failure}
            {@render failure()}
        {:else if lists.length === 0 && !isLoading}
            <p class={emptyTextClass}>リストはありません</p>
        {/if}
    </div>
    <div class="border-line border-t p-3">
        <form onsubmit={handleAddList} class="flex gap-2">
            <label class="sr-only" for="add-list-title">新しいリスト</label>
            <input
                id="add-list-title"
                type="text"
                bind:value={addListTitle}
                readonly={adding}
                bind:this={addInputEl}
                oninput={() => (addError = "")}
                aria-invalid={addError ? "true" : undefined}
                aria-describedby={addError ? "add-list-error" : undefined}
                placeholder="新しいリスト"
                class="min-w-0 flex-1 {inputClass}"
            />
            <Button
                type="submit"
                aria-label="リストを追加"
                variant="primary"
                busy={adding}
            >
                追加
            </Button>
        </form>
        {#if addError}<p
                id="add-list-error"
                role="alert"
                class="mt-1 {errorTextClass}"
            >
                {addError}
            </p>{/if}
    </div>
</aside>
