<script lang="ts">
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import {
        actionAreaClass,
        nameAreaClass,
    } from "#lib/components/ui/styles.ts";

    interface Props {
        title: string;
        onBack: () => void;
        onClear: () => void;
    }

    let { title, onBack, onClear }: Props = $props();
</script>

<div
    class="flex shrink-0 items-center justify-between gap-2 px-3 pt-4 pb-3 sm:[scrollbar-gutter:stable] sm:overflow-y-hidden sm:px-4"
>
    <div class="flex min-w-0 flex-1 items-center gap-1">
        <IconButton
            onclick={onBack}
            class="shrink-0 sm:hidden"
            aria-label="リスト一覧に戻る"
            title="戻る"
        >
            <svg
                class="h-5 w-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
            >
                <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M15 19l-7-7 7-7"
                />
            </svg>
        </IconButton>
        <h2
            class="{nameAreaClass} font-semibold text-gray-800 dark:text-gray-100"
        >
            {title}
        </h2>
    </div>
    <Button
        onclick={onClear}
        variant="secondary"
        class={actionAreaClass}
        title="完了済みタスクを非表示にする"
    >
        <span class="sm:hidden">非表示</span><span class="hidden sm:inline">
            完了済みを非表示
        </span>
    </Button>
</div>
