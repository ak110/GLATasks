<script lang="ts">
    import { rowCardClass } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        attachments?: File[];
        onAdd: (files: File[]) => void;
        onRemove?: (index: number) => void;
    }

    let {
        attachments = undefined,
        onAdd,
        onRemove = undefined,
    }: Props = $props();

    function handleFileChange(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        if (input.files) {
            onAdd(Array.from(input.files));
        }
        input.value = "";
    }
</script>

{#if attachments && attachments.length > 0}
    <ul
        class="mb-2 flex max-h-48 flex-col gap-1 overflow-y-auto"
        data-testid="selected-attachments"
    >
        {#each attachments as file, i (i)}
            <li class="flex items-center justify-between gap-2 {rowCardClass}">
                <span
                    class="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-200"
                    title={file.name}
                >
                    {file.name}
                </span>
                <IconButton
                    onclick={() => onRemove?.(i)}
                    tone="danger"
                    aria-label={`${file.name}を削除`}
                    title="削除"
                >
                    🗑️
                </IconButton>
            </li>
        {/each}
    </ul>
{/if}
<input
    type="file"
    multiple
    onchange={handleFileChange}
    class="block w-full text-base text-gray-700 file:mr-3 file:cursor-pointer file:rounded file:border file:border-solid file:border-gray-300 file:bg-white file:px-3 file:py-1.5 file:text-gray-600 hover:file:bg-gray-50 dark:text-gray-200 dark:file:border-gray-600 dark:file:bg-gray-800 dark:file:text-gray-300 dark:hover:file:bg-gray-700"
/>
