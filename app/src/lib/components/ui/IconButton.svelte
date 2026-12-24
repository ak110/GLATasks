<script lang="ts">
    import type { HTMLButtonAttributes } from "svelte/elements";

    interface Props extends HTMLButtonAttributes {
        "aria-label": string;
        tone?: "default" | "danger" | "dangerActive" | "inherit" | "overlay";
        size?: "md" | "touch";
        class?: string;
    }

    let {
        tone = "default",
        size = "md",
        class: className = "",
        type = "button",
        children,
        ...rest
    }: Props = $props();

    const toneClasses = {
        default:
            "rounded-control text-sub hover:bg-button-hover hover:text-body focus-visible:outline-focus",
        danger: "rounded-control text-sub hover:bg-danger-quiet hover:text-danger focus-visible:outline-focus",
        dangerActive:
            "rounded-control bg-danger-quiet text-danger ring-2 ring-danger hover:bg-danger/20 focus-visible:outline-focus",
        inherit:
            "rounded-control hover:bg-current/15 focus-visible:outline-current",
        overlay:
            "rounded-full bg-body text-surface shadow-overlay hover:bg-sub focus-visible:outline-focus",
    };
    const sizeClasses = {
        md: "min-h-8 min-w-8 p-1",
        touch: "min-h-11 min-w-11 focus-visible:-outline-offset-2 sm:min-w-6",
    };
</script>

<button
    {...rest}
    {type}
    class={[
        "inline-grid cursor-pointer place-items-center align-middle text-base focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50",
        toneClasses[tone],
        tone === "overlay" ? "p-2" : sizeClasses[size],
        className,
    ]}
>
    {@render children?.()}
</button>
