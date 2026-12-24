<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { leadTextClass } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        keywords: string[];
        onClear: () => void;
    }

    let { keywords, onClear }: Props = $props();
</script>

{#if keywords.length > 0}
    <div
        class="mb-2 flex items-center gap-1 {leadTextClass}"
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
            <Icon name="close" />
        </IconButton>
    </div>
{/if}
