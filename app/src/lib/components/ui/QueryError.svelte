<script lang="ts">
    import { errorBoxClass } from "#lib/components/ui/styles.ts";
    import type { Snippet } from "svelte";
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
        disabled={isFetching}
        onclick={(event) => {
            event.currentTarget
                .closest<HTMLElement>("[data-retry-focus]")
                ?.focus();
            void onRetry();
        }}
    >
        再試行
    </Button>
</div>
