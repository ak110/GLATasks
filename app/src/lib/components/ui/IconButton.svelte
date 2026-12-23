<script lang="ts">
    import type { HTMLButtonAttributes } from "svelte/elements";

    interface Props extends HTMLButtonAttributes {
        "aria-label": string;
        tone?: "default" | "danger" | "dangerActive" | "inherit" | "overlay";
        size?: "md" | "touch";
        /** 余白や表示条件など、置く場所の指定だけに使う。 */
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
            "rounded text-gray-600 hover:bg-gray-200 hover:text-gray-700 focus-visible:outline-blue-500 dark:text-gray-300 dark:hover:bg-gray-600 dark:hover:text-gray-200",
        danger: "rounded text-gray-600 hover:bg-red-50 hover:text-red-600 focus-visible:outline-blue-500 dark:text-gray-300 dark:hover:bg-red-900/30 dark:hover:text-red-400",
        dangerActive:
            "rounded bg-red-100 text-red-600 ring-2 ring-red-400 hover:bg-red-200 focus-visible:outline-blue-500 dark:bg-red-900 dark:text-red-300 dark:ring-red-500 dark:hover:bg-red-800",
        inherit:
            "rounded hover:bg-black/10 focus-visible:outline-current dark:hover:bg-white/10",
        overlay:
            "rounded-full bg-gray-800 text-white shadow hover:bg-gray-700 focus-visible:outline-white",
    };
    const sizeClasses = {
        md: "p-1",
        // 指で押す狭い幅では44px以上を確保する
        touch: "min-w-11 px-2 py-2.5 focus-visible:-outline-offset-2 sm:min-w-6",
    };
</script>

<button
    {...rest}
    {type}
    class={[
        "cursor-pointer text-base focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50",
        toneClasses[tone],
        tone === "overlay" ? "p-2" : sizeClasses[size],
        className,
    ]}
>
    {@render children?.()}
</button>
