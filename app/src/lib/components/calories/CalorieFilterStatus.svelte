<script lang="ts">
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        keywords: string[];
        onClear: () => void;
    }

    let { keywords, onClear }: Props = $props();
</script>

{#if keywords.length > 0}
    <div
        class="mb-2 flex items-center gap-1 text-sm text-gray-600 dark:text-gray-300"
        role="status"
        data-testid="calorie-filter-status"
    >
        <span class="min-w-0 truncate">
            {keywords.map((keyword) => `「${keyword}」`).join("")}で検索中
        </span>
        <IconButton
            onclick={onClear}
            aria-label="検索を解除"
            title="検索を解除"
        >
            ×
        </IconButton>
    </div>
{/if}
