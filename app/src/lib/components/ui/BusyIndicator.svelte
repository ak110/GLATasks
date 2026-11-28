<script lang="ts">
    interface Props {
        label: string;
    }

    let { label }: Props = $props();
</script>

<span role="status" class="inline-flex items-center">
    <svg
        aria-hidden="true"
        data-testid="busy-indicator"
        class="size-4 animate-spin text-gray-500 dark:text-gray-400"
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
</span>
