<script lang="ts">
    import { revealFocusOnTab } from "#lib/actions/keep-focus-visible.ts";
    import type { Snippet } from "svelte";

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<!--
    relativeは絶対配置の子孫の含有ブロックをこの領域へ固定する。
    位置指定の祖先が無い絶対配置の要素は初期包含ブロックを基準に配置される。
    この場合はsr-onlyのような要素がスクロール領域の外側へ出て、文書ルートの高さを増やす。
-->
<div
    {@attach revealFocusOnTab}
    class="relative flex min-h-0 flex-1 scroll-py-3 flex-col overflow-y-auto"
    data-testid="page-scroll-area"
>
    {@render children()}
</div>
