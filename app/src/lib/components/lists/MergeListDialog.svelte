<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { untrack } from "svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";

    import type { ListInfo } from "#lib/types.ts";

    interface Props {
        session: object;
        open: boolean;
        sourceList: Pick<ListInfo, "id" | "title">;
        allLists: ListInfo[];
        taskCount: number;
        submitting?: boolean;
        onSubmit: (targetListId: number, isCurrent: () => boolean) => void;
        onClose: () => void;
    }

    let {
        session,
        open,
        sourceList,
        allLists,
        taskCount,
        submitting = false,
        onSubmit,
        onClose,
    }: Props = $props();

    let selectedTargetId = $state("");
    const dialogSession = $derived(session);
    const sourceId = $derived(sourceList.id);
    const dialogOpen = $derived(open);

    let targetCandidates = $derived(
        allLists.filter((l) => l.status === "active" && l.id !== sourceList.id),
    );

    $effect(() => {
        void dialogSession;
        void sourceId;
        if (dialogOpen) {
            selectedTargetId = untrack(() =>
                targetCandidates.length > 0
                    ? String(targetCandidates[0].id)
                    : "",
            );
        }
    });

    function handleSubmit() {
        if (selectedTargetId && !submitting) {
            const target = selectedTargetId;
            onSubmit(Number(target), () => selectedTargetId === target);
        }
    }
</script>

<Dialog {open} title="リストの統合" widthClass="max-w-md" {onClose}>
    <p class="mb-4 text-gray-700 dark:text-gray-200">
        「{sourceList.title}」の{taskCount}件のタスクを別のリストに移動し、このリストを削除します。
    </p>

    <div class="mb-4">
        <label class={fieldLabelClass} for="merge-target"> 統合先リスト </label>
        <select
            id="merge-target"
            bind:value={selectedTargetId}
            class="w-full {inputClass}"
        >
            {#each targetCandidates as l (l.id)}
                <option value={String(l.id)}>{l.title}</option>
            {/each}
        </select>
    </div>

    <p class={errorTextClass}>この操作は元に戻せません。</p>

    <DialogActions>
        <BusyIndicator busy={submitting} label="統合中" />
        <CancelButton />
        <Button
            onclick={handleSubmit}
            disabled={!selectedTargetId || submitting}
            variant="danger"
            size="lg"
        >
            統合
        </Button>
    </DialogActions>
</Dialog>
