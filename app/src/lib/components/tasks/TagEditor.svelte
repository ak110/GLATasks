<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { chipClass, inputClass } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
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
                    class="{chipClass} {getTagColorClass(tag.color)}"
                    data-testid="tag-editor-current"
                >
                    {tag.name}
                    <button
                        type="button"
                        onclick={() => removeTag(tag.name)}
                        class="rounded-chip -mr-1 grid size-6 cursor-pointer place-items-center opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-current"
                        aria-label="タグ {tag.name} を外す"
                        title="外す"
                    >
                        <Icon name="close" size="text" />
                    </button>
                </span>
            {/each}
        </div>
    {/if}
    {#if availableCandidates.length > 0}
        <div class="flex flex-col gap-1">
            <span class="text-hint text-sm"> 候補: </span>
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
                            class="rounded-chip inline-flex cursor-pointer items-center gap-0.5 px-1.5 py-0.5 text-base leading-tight hover:underline {getTagColorClass(
                                candidate.color,
                            )}"
                            data-testid="tag-editor-candidate"
                        >
                            <Icon name="add" size="text" />{candidate.name}
                        </button>
                    {/each}
                </div>
            </div>
        </div>
    {/if}
    <div class="flex items-center gap-2">
        <input
            type="text"
            bind:value={input}
            onkeydown={handleInputKeydown}
            placeholder="新しいタグ"
            maxlength={40}
            aria-label="新しいタグ"
            class="min-w-0 flex-1 {inputClass}"
            data-testid="tag-editor-input"
        />
        <Button
            onclick={handleAddClick}
            disabled={!input.trim()}
            variant="secondary"
            data-testid="tag-editor-add"
        >
            追加
        </Button>
    </div>
</div>
