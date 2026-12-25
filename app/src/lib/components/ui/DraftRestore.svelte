<script lang="ts" generics="T extends object">
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import type { Draft } from "#lib/client/ui/drafts.svelte.ts";

    interface Props {
        draft: Draft<T>;
        focus: () => HTMLElement | null | undefined;
        class?: string;
    }

    let { draft, focus, class: className = "" }: Props = $props();

    async function restore() {
        draft.restore();
        await tick();
        // pyfltr: allow-comment — どちらを使うかを選ぶ時は、`DraftChoice`がフォーカスを受け取る。
        if (!draft.conflict) focus()?.focus();
    }
</script>

{#if draft.reserved}
    <div
        class={className}
        style:visibility={draft.offered ? undefined : "hidden"}
        data-testid="draft-restore"
    >
        <Button variant="secondary" onclick={restore}>
            前回の書きかけを戻す
        </Button>
    </div>
{/if}
