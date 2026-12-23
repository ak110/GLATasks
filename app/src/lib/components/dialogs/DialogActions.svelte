<script lang="ts">
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import type { Snippet } from "svelte";

    interface Props {
        aside?: Snippet;
        busy?: boolean;
        busyLabel?: string;
        children: Snippet;
    }

    let { aside, busy, busyLabel = "保存中", children }: Props = $props();
</script>

<div class="relative mt-6 flex flex-wrap items-center gap-2">
    {@render aside?.()}
    <!-- pyfltr: allow-comment — 待つ間にボタンが折り返して動かないよう、ボタンの上の余白に置く -->
    {#if busy !== undefined}
        <div class="absolute right-0 bottom-full mb-1 flex">
            <BusyIndicator {busy} label={busyLabel} />
        </div>
    {/if}
    <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
        {@render children()}
    </div>
</div>
