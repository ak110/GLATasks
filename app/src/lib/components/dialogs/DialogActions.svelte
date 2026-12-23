<script lang="ts">
    import type { Snippet } from "svelte";
    import { useDialogClose } from "./dialog-context.ts";

    interface Props {
        aside?: Snippet;
        children: Snippet;
    }

    let { aside, children }: Props = $props();
    const inDialog = useDialogClose() !== undefined;
</script>

<div
    class={[
        "flex flex-wrap items-center gap-2",
        inDialog
            ? "sticky bottom-0 -mx-6 mt-3 -mb-3 bg-white px-6 py-3 dark:bg-gray-800"
            : "mt-6",
    ]}
>
    {@render aside?.()}
    <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        {@render children()}
    </div>
</div>
