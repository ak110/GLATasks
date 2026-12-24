<script lang="ts">
    import type { HTMLButtonAttributes } from "svelte/elements";

    interface Props extends Omit<HTMLButtonAttributes, "class"> {
        selected: boolean;
    }

    let { selected, type = "button", children, ...rest }: Props = $props();
</script>

<button
    {...rest}
    {type}
    aria-pressed={selected}
    class={[
        "rounded-control focus-visible:outline-focus cursor-pointer border px-2 py-1.5 text-base focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
        selected
            ? "bg-primary text-on-primary border-transparent"
            : "border-control bg-surface text-body hover:bg-hover",
    ]}
>
    {@render children?.()}
</button>
