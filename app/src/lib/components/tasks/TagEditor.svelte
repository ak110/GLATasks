<script lang="ts">
    import type { TagInfo, TagColorKey } from "#lib/types.ts";
    import { getTagColorClass, resolveTagColor } from "#lib/tag-palette.ts";

    interface Props {
        tags: TagInfo[];
        candidates: TagInfo[];
        input?: string;
    }

    let {
        tags = $bindable(),
        candidates,
        input = $bindable(""),
    }: Props = $props();

    const availableCandidates = $derived(
        candidates.filter((c) => !tags.some((t) => t.name === c.name)),
    );

    function addTag(name: string, presetColor?: TagColorKey) {
        const trimmed = name.trim();
        if (!trimmed) return;
        if (tags.some((t) => t.name === trimmed)) return;
        const color = presetColor ?? resolveTagColor(trimmed, tags);
        tags = [...tags, { name: trimmed, color }];
    }

    function removeTag(name: string) {
        tags = tags.filter((t) => t.name !== name);
    }

    function handleInputKeydown(e: KeyboardEvent) {
        if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            addTag(input);
            input = "";
        }
    }

    function handleAddClick() {
        addTag(input);
        input = "";
    }
</script>

<div class="flex flex-col gap-1.5" data-testid="tag-editor">
    {#if tags.length > 0}
        <div
            class="flex max-h-32 flex-wrap gap-1 overflow-y-auto"
            data-testid="tag-editor-current-list"
        >
            {#each tags as tag (tag.name)}
                <span
                    class="inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-sm leading-tight wrap-anywhere {getTagColorClass(
                        tag.color,
                    )}"
                    data-testid="tag-editor-current"
                >
                    {tag.name}
                    <button
                        type="button"
                        onclick={() => removeTag(tag.name)}
                        class="cursor-pointer text-base opacity-70 hover:opacity-100"
                        aria-label="タグ {tag.name} を外す"
                        title="外す"
                    >
                        ✕
                    </button>
                </span>
            {/each}
        </div>
    {/if}
    {#if availableCandidates.length > 0}
        <div class="flex flex-col gap-1">
            <span class="text-sm text-gray-500 dark:text-gray-400">
                候補:
            </span>
            <div
                class="max-h-32 overflow-y-auto"
                data-testid="tag-editor-candidates-list"
            >
                <div class="flex flex-wrap items-center gap-1">
                    {#each availableCandidates as candidate (candidate.name)}
                        <button
                            type="button"
                            onclick={() =>
                                addTag(candidate.name, candidate.color)}
                            class="inline-flex cursor-pointer items-center rounded px-1.5 py-0.5 text-base leading-tight opacity-70 hover:opacity-100 {getTagColorClass(
                                candidate.color,
                            )}"
                            data-testid="tag-editor-candidate"
                        >
                            + {candidate.name}
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}
    <div class="flex items-center gap-1">
        <input
            type="text"
            bind:value={input}
            onkeydown={handleInputKeydown}
            placeholder="新しいタグ"
            maxlength={40}
            aria-label="新しいタグ"
            class="min-w-0 flex-1 rounded border border-gray-200 px-2 py-1 text-base focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            data-testid="tag-editor-input"
        />
        <button
            type="button"
            onclick={handleAddClick}
            disabled={!input.trim()}
            class="cursor-pointer rounded px-2 py-1 text-base text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400 dark:text-gray-300 dark:hover:bg-gray-700 dark:disabled:text-gray-500"
            data-testid="tag-editor-add"
        >
            追加
        </button>
    </div>
</div>
