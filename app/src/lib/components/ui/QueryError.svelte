<script lang="ts">
    import { errorBoxClass } from "#lib/components/ui/styles.ts";
    import { tick, type Snippet } from "svelte";
    import type { Attachment } from "svelte/attachments";
    import { hashKey, type QueryKey } from "@tanstack/svelte-query";
    import Button from "./Button.svelte";

    interface Props {
        message: string;
        queryKey: QueryKey;
        isFetching: boolean;
        onRetry: () => unknown;
        class?: string;
        retryAttachment?: Attachment<HTMLButtonElement>;
        children?: Snippet;
    }

    let {
        message,
        queryKey,
        isFetching,
        onRetry,
        class: className = "",
        retryAttachment,
        children,
    }: Props = $props();
</script>

<div
    role="alert"
    data-query-error-key={hashKey(queryKey)}
    class={[errorBoxClass, className]}
>
    <p>{message}</p>
    {@render children?.()}
    <Button
        {@attach retryAttachment}
        variant="secondary"
        class="mt-2"
        busy={isFetching}
        onclick={(event) => {
            if (isFetching) return;
            const button = event.currentTarget;
            const target = button.closest<HTMLElement>("[data-retry-focus]");
            target?.focus();
            const area = button.closest<HTMLElement>("main,form,dialog");
            void onRetry();
            if (!target && !retryAttachment && area) {
                void tick().then(() => {
                    if (
                        button.isConnected ||
                        !area.isConnected ||
                        document.activeElement !== document.body
                    )
                        return;
                    if (!area.hasAttribute("tabindex")) area.tabIndex = -1;
                    area.focus({ preventScroll: true });
                });
            }
        }}
    >
        再試行
    </Button>
</div>
