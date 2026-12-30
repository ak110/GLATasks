<script lang="ts">
    import type { HTMLButtonAttributes } from "svelte/elements";
    import {
        buttonClass,
        blockBusyClick,
        type ButtonSize,
        type ButtonVariant,
    } from "./button.ts";

    interface Props extends HTMLButtonAttributes {
        variant: ButtonVariant;
        size?: ButtonSize;
        class?: string;
        // pyfltr: allow-comment — 送信中。`disabled`と違い、押したボタンにフォーカスが残る。フォームからの送信は送る側でも止める。
        busy?: boolean;
        element?: HTMLButtonElement | null;
    }

    let {
        variant,
        size = "md",
        class: className = "",
        type = "button",
        busy = false,
        element = $bindable(null),
        children,
        onclick,
        ...rest
    }: Props = $props();
</script>

<button
    {...rest}
    {type}
    onclick={busy ? blockBusyClick : onclick}
    aria-disabled={busy || undefined}
    class={[buttonClass(variant, size), className]}
    bind:this={element}
>
    {@render children?.()}
</button>
