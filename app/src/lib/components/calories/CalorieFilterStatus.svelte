<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { leadTextClass } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        keywords: string[];
        onClear: () => void;
        focus: () => HTMLElement | null | undefined;
    }

    let { keywords, onClear, focus }: Props = $props();

    function clear() {
        onClear();
        focus()?.focus();
    }
</script>

{#if keywords.length > 0}
    <div
        class="mb-2 flex items-center gap-1 {leadTextClass}"
        role="status"
        data-testid="calorie-filter-status"
    >
        <span class="min-w-0 wrap-anywhere">
            {keywords.map((keyword) => `「${keyword}」`).join("")}で検索中
        </span>
        <IconButton
            onclick={clear}
            class="shrink-0"
            aria-label="検索を解除"
            title="検索を解除"
        >
            <Icon name="close" />
        </IconButton>
    </div>
{/if}
