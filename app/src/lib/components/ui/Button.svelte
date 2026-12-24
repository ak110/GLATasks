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
        // pyfltr: allow-comment — 送信中。`disabled`と違い、押したボタンにフォーカスが残る。押せてしまうため、送る側でも二重の送信を止める。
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
        ...rest
    }: Props = $props();
</script>

<button
    {...rest}
    {type}
    aria-disabled={busy || undefined}
    class={[buttonClass(variant, size), className]}
    bind:this={element}
>
    {@render children?.()}
</button>
