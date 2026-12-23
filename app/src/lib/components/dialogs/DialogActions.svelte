<script lang="ts">
    import type { Snippet } from "svelte";

    interface Props {
        aside?: Snippet;
        children: Snippet;
    }

    let { aside, children }: Props = $props();
</script>

<div class="mt-6 flex flex-wrap items-center gap-2">
    {@render aside?.()}
    <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        {@render children()}
    </div>
</div>
