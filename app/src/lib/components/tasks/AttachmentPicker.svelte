<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { rowCardClass } from "#lib/components/ui/styles.ts";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    interface Props {
        attachments?: File[];
        onAdd: (files: File[]) => void;
        onRemove?: (index: number) => void;
        describedBy?: string;
    }

    let {
        attachments = undefined,
        onAdd,
        onRemove = undefined,
        describedBy = undefined,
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
        class="-mx-1 -mt-1 mb-1 flex max-h-50 scroll-py-1 flex-col gap-1 overflow-y-auto p-1"
        data-testid="selected-attachments"
    >
        {#each attachments as file, i (i)}
            <li class="flex items-center justify-between gap-2 {rowCardClass}">
                <span
                    class="text-body min-w-0 flex-1 truncate"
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
                    <Icon name="delete" />
                </IconButton>
            </li>
        {/each}
    </ul>
{/if}
<input
    type="file"
    multiple
    aria-describedby={describedBy}
    onchange={handleFileChange}
    class="text-body file:rounded-control file:bg-button file:text-body hover:file:bg-button-hover block w-full text-base file:mr-3 file:cursor-pointer file:border file:border-solid file:border-transparent file:px-3 file:py-1.5 file:font-medium"
/>
