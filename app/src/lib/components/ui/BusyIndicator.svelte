<script lang="ts">
    interface Props {
        busy: boolean;
        label: string;
    }

    let { busy, label }: Props = $props();
</script>

<span aria-live="polite" aria-atomic="true" class="inline-flex items-center">
    {#if busy}
        <svg
            aria-hidden="true"
            data-testid="busy-indicator"
            class="size-4 text-gray-500 motion-safe:animate-spin dark:text-gray-400"
            viewBox="0 0 24 24"
            fill="none"
        >
            <circle
                class="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                stroke-width="4"
            />
            <path
                class="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z"
            />
        </svg>
        <span class="sr-only">{label}</span>
    {/if}
</span>
