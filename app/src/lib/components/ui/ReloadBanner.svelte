<script lang="ts">
    import Button from "./Button.svelte";
    import type { Snippet } from "svelte";
    interface Props {
        testId: string;
        children: Snippet;
        showReloadButton?: boolean;
        actions?: Snippet;
    }
    let {
        testId,
        children,
        showReloadButton = true,
        actions,
    }: Props = $props();

    function reloadPage(): void {
        // eslint-disable-next-line no-restricted-syntax -- 利用者の操作で起こる再読み込み。通信断ならオフライン画面になるが、利用者が求めた結果である
        location.reload();
    }
</script>

<div
    class="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-blue-600 px-4 py-2 text-base text-white shadow-md dark:bg-blue-700"
    role="status"
    data-testid={testId}
>
    <span class="min-w-0">{@render children()}</span>
    {#if actions || showReloadButton}
        <div class="flex shrink-0 flex-wrap items-center gap-2">
            {@render actions?.()}
            {#if showReloadButton}
                <Button
                    variant={actions ? "bannerSecondary" : "banner"}
                    onclick={reloadPage}
                >
                    再読み込み
                </Button>
            {/if}
        </div>
    {/if}
</div>
