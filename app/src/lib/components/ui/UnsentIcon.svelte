<script lang="ts">
    interface Props {
        label?: string;
    }
    let { label = "まだ送信していません" }: Props = $props();
</script>

<span
    class="inline-flex shrink-0 text-amber-700 dark:text-amber-400"
    role="img"
    aria-label={label}
    title={label}
    data-testid="unsent-icon"
>
    <svg
        aria-hidden="true"
        class="size-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19.4 10 4 4 0 0 1 18 18" />
        <path d="M12 21v-8" />
        <path d="m9 15 3-3 3 3" />
    </svg>
</span>
