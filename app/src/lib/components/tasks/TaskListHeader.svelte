<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        actionAreaClass,
        nameAreaClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";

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
            data-back-to-lists
            class="shrink-0 sm:hidden"
            aria-label="リスト一覧に戻る"
            title="戻る"
        >
            <Icon name="back" />
        </IconButton>
        <h2 class="{nameAreaClass} {sectionTitleClass}">
            {title}
        </h2>
    </div>
    <Button
        onclick={onClear}
        variant="secondary"
        class={actionAreaClass}
        title="完了済みタスクを非表示にする"
    >
        <span class="sm:hidden">完了を非表示</span><span
            class="hidden sm:inline"
        >
            完了済みを非表示
        </span>
    </Button>
</div>
