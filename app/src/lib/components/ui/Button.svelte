<script lang="ts">
    import type { HTMLButtonAttributes } from "svelte/elements";
    import {
        buttonClass,
        type ButtonSize,
        type ButtonVariant,
    } from "./button.ts";

    interface Props extends HTMLButtonAttributes {
        variant: ButtonVariant;
        size?: ButtonSize;
        class?: string;
        element?: HTMLButtonElement | null;
    }

    let {
        variant,
        size = "md",
        class: className = "",
        type = "button",
        element = $bindable(null),
        children,
        ...rest
    }: Props = $props();
</script>

<button
    {...rest}
    {type}
    class={[buttonClass(variant, size), className]}
    bind:this={element}
>
    {@render children?.()}
</button>
