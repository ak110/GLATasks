<script lang="ts">
    import type { Snippet } from "svelte";
    import {
        cardClass,
        errorBoxClass,
        pageTitleClass,
    } from "#lib/components/ui/styles.ts";
    import PageScrollArea from "./PageScrollArea.svelte";

    interface Props {
        title: string;
        error?: string | null;
        children: Snippet;
        footer?: Snippet;
    }

    let { title, error, children, footer }: Props = $props();
</script>

<PageScrollArea>
    <div class="flex flex-1 items-center justify-center p-3 sm:p-4">
        <main
            class="w-full max-w-md min-w-0 text-gray-800 sm:p-6 dark:text-gray-100 {cardClass}"
        >
            <h1 class="mb-5 {pageTitleClass}">{title}</h1>
            {#if error}
                <p role="alert" class="mb-4 {errorBoxClass}">{error}</p>
            {/if}
            {@render children()}
            {#if footer}
                <div class="mt-5">{@render footer()}</div>
            {/if}
        </main>
    </div>
</PageScrollArea>
