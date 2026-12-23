<script lang="ts" generics="T extends object">
    import { leadTextClass } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import type { Draft } from "#lib/client/ui/drafts.svelte.ts";

    interface Props {
        draft: Draft<T>;
        focus: () => HTMLElement | null | undefined;
        // pyfltr: allow-comment — 同じ操作のボタンが欄の横にある時はfalseにする。
        discardable?: boolean;
        class?: string;
    }

    let {
        draft,
        focus,
        discardable = true,
        class: className = "",
    }: Props = $props();

    async function discard() {
        draft.discard();
        await tick();
        focus()?.focus();
    }
</script>

{#if draft.restored}
    <div
        class="flex flex-wrap items-center gap-x-3 gap-y-1 {className}"
        data-testid="draft-notice"
    >
        <p role="status" class={leadTextClass}>書きかけを戻しました。</p>
        {#if discardable}
            <Button variant="secondary" onclick={discard}>
                {draft.kind === "edit" ? "元の内容に戻す" : "書きかけを消す"}
            </Button>
        {/if}
    </div>
{/if}
