<script lang="ts" generics="T extends object">
    import {
        comparedTextClass,
        leadTextClass,
    } from "#lib/components/ui/styles.ts";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import type { Draft } from "#lib/client/ui/drafts.svelte.ts";

    interface Props {
        draft: Draft<T>;
        describe: (value: T) => string;
        focus: () => HTMLElement | null | undefined;
    }

    let { draft, describe, focus }: Props = $props();

    async function choose(use: () => void) {
        use();
        await tick();
        focus()?.focus();
    }
</script>

{#if draft.conflict}
    <div data-testid="draft-choice">
        <p role="status" class="mb-3 {leadTextClass}">
            書きかけがありますが、書き始めた後に内容が変わりました。どちらを使うかを選んでください。
        </p>
        <div class="grid gap-3 sm:grid-cols-2">
            <div class="min-w-0">
                <p class="font-semibold">書きかけ</p>
                <p class={comparedTextClass} data-testid="draft-choice-draft">
                    {describe(draft.conflict.draft)}
                </p>
            </div>
            <div class="min-w-0">
                <p class="font-semibold">今の内容</p>
                <p class={comparedTextClass} data-testid="draft-choice-current">
                    {describe(draft.conflict.current)}
                </p>
            </div>
        </div>
        <DialogActions>
            <Button
                variant="secondary"
                size="lg"
                onclick={() => choose(draft.useCurrent)}
            >
                今の内容を使う
            </Button>
            <Button
                variant="primary"
                size="lg"
                onclick={() => choose(draft.useDraft)}
            >
                書きかけを使う
            </Button>
        </DialogActions>
    </div>
{/if}
