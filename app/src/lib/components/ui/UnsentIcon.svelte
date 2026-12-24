<script lang="ts">
    import Icon from "./Icon.svelte";

    interface Props {
        label?: string;
    }
    let { label = "まだ送信していません" }: Props = $props();
</script>

<span
    class="text-warning inline-flex shrink-0"
    role="img"
    aria-label={label}
    title={label}
    data-testid="unsent-icon"
>
    <Icon name="unsent" size="text" />
</span>
