<script lang="ts">
    import { ICON_PATHS, type IconName } from "./icons.ts";

    interface Props {
        name: IconName;
        // pyfltr: allow-comment — buttonはアイコンだけの操作、textは文字と並べる時に使う。
        size?: "button" | "text";
    }

    let { name, size = "button" }: Props = $props();
</script>

<svg
    aria-hidden="true"
    data-icon={name}
    class="shrink-0 {size === 'button' ? 'size-5' : 'size-4.5'}"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
>
    <path d={ICON_PATHS[name]} />
</svg>
