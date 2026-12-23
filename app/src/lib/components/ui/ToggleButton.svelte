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
        "cursor-pointer rounded border px-2 py-1.5 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50",
        selected
            ? "border-transparent bg-blue-600 text-white"
            : "border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700",
    ]}
>
    {@render children?.()}
</button>
