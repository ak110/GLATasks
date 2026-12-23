<script lang="ts" generics="T extends object">
    import {
        comparedTextClass,
        leadTextClass,
    } from "#lib/components/ui/styles.ts";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { onMount, tick } from "svelte";
    import type { Draft } from "#lib/client/ui/drafts.svelte.ts";

    interface Props {
        draft: Draft<T>;
        describe: (value: T) => string;
        // pyfltr: allow-comment — 開いたままのダイアログの中身がこの選択に替わる時に使う。
        focusOnOpen?: boolean;
        focus: () => HTMLElement | null | undefined;
    }

    let { draft, describe, focus, focusOnOpen = false }: Props = $props();
    let draftEl = $state<HTMLElement>();
    onMount(() => {
        if (focusOnOpen) draftEl?.focus();
    });

    // pyfltr: allow-comment — 長い本文でも、両方の見出しと選ぶボタンが画面に収まる高さにし、続きは枠の中で読む。
    const textClass =
        "max-h-[clamp(4rem,calc((100dvh-24rem)/2),20rem)] overflow-y-auto focus-visible:outline-2 focus-visible:outline-blue-500 sm:max-h-[max(6rem,calc(100dvh-20rem))]";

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
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <div
                    bind:this={draftEl}
                    class="{comparedTextClass} {textClass}"
                    data-testid="draft-choice-draft"
                    role="region"
                    aria-label="書きかけの内容"
                    tabindex="0"
                >
                    {describe(draft.conflict.draft)}
                </div>
            </div>
            <div class="min-w-0">
                <p class="font-semibold">今の内容</p>
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <div
                    class="{comparedTextClass} {textClass}"
                    data-testid="draft-choice-current"
                    role="region"
                    aria-label="今の内容"
                    tabindex="0"
                >
                    {describe(draft.conflict.current)}
                </div>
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
