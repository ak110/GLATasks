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
        /** 余白や幅など、置く場所の指定だけに使う。 */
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
