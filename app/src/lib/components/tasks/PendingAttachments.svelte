<script lang="ts">
    import { missingAttachments } from "#lib/client/attachments/pending-attachments.svelte.ts";
    import { hintTextClass } from "#lib/components/ui/styles.ts";
    import type { AttachmentMeta } from "#lib/types.ts";
    import type { Snippet } from "svelte";

    interface Props {
        taskId: number;
        attachments: AttachmentMeta[];
        picker?: Snippet<[string | undefined]>;
    }

    let { taskId, attachments, picker }: Props = $props();
    const hintId = $props.id();
    let missing = $state.raw<string[]>([]);
    $effect(() => {
        missing = missingAttachments(taskId, attachments);
    });
</script>

{#if missing.length}
    <p
        role="status"
        id={hintId}
        class="wrap-anywhere {hintTextClass} {picker ? 'mb-1' : 'mt-1'}"
        data-testid="task-missing-files"
    >
        {picker
            ? "添付ファイルを付け直してください"
            : "編集画面で添付ファイルを付け直してください"}（{missing.join(
            "、",
        )}）。
    </p>
{/if}
{@render picker?.(missing.length ? hintId : undefined)}
