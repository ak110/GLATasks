<script lang="ts">
    import type { Snippet } from "svelte";
    import {
        leadTextClass,
        pageTitleClass,
    } from "#lib/components/ui/styles.ts";
    import PageScrollArea from "./PageScrollArea.svelte";

    interface Props {
        title: string;
        description?: string;
        actions?: Snippet;
        fill?: boolean;
        wide?: boolean;
        failure?: Snippet;
        children: Snippet;
    }

    let {
        title,
        description,
        actions,
        fill = false,
        wide = false,
        failure,
        children,
    }: Props = $props();
</script>

<PageScrollArea>
    <main
        class={[
            "text-body mx-auto w-full min-w-0 px-3 py-4 sm:px-4 sm:py-6",
            wide ? "max-w-7xl" : "xl:max-w-285",
            fill && "flex flex-1 flex-col",
        ]}
    >
        <div
            class="mb-5 flex shrink-0 flex-wrap items-center justify-between gap-2"
        >
            <div>
                <h1 class={pageTitleClass}>{title}</h1>
                {#if description}
                    <p class="mt-1 {leadTextClass}">{description}</p>
                {/if}
            </div>
            {#if actions}
                <div class="flex flex-wrap gap-2">{@render actions()}</div>
            {/if}
        </div>
        {@render children()}
    </main>
</PageScrollArea>
{#if failure}
    <div
        class={[
            "mx-auto w-full shrink-0 px-3 py-2 sm:px-4",
            wide ? "max-w-7xl" : "xl:max-w-285",
        ]}
    >
        {@render failure()}
    </div>
{/if}
