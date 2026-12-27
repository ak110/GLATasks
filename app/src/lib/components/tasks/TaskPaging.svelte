<script lang="ts">
    import { inputClass } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";

    let {
        data,
        onPage,
    }: {
        data: { page: number; pageSize: number; total: number };
        onPage: (page: number) => void;
    } = $props();

    const pageCount = $derived(
        Math.max(1, Math.ceil(data.total / data.pageSize)),
    );
    function jump(event: SubmitEvent) {
        event.preventDefault();
        if (!(event.currentTarget instanceof HTMLFormElement)) return;
        const requested = Number(new FormData(event.currentTarget).get("page"));
        if (
            Number.isInteger(requested) &&
            requested >= 1 &&
            requested <= pageCount
        ) {
            onPage(requested - 1);
        }
    }
</script>

{#if pageCount > 1}
    <nav
        aria-label="ページ切り替え"
        class="text-body flex shrink-0 flex-wrap items-center justify-center gap-3 p-2"
    >
        <Button
            variant="secondary"
            busy={data.page === 0}
            onclick={() => {
                if (data.page > 0) onPage(data.page - 1);
            }}
        >
            前のページ
        </Button>
        <span role="status">{data.page + 1} / {pageCount}</span>
        <Button
            variant="secondary"
            busy={data.page + 1 >= pageCount}
            onclick={() => {
                if (data.page + 1 < pageCount) onPage(data.page + 1);
            }}
        >
            次のページ
        </Button>
        <form class="flex items-center gap-2" onsubmit={jump}>
            <input
                type="number"
                name="page"
                aria-label="ページ番号"
                class="w-20 {inputClass}"
                min="1"
                max={pageCount}
                value={data.page + 1}
                required
            />
            <Button type="submit" variant="secondary">移動</Button>
        </form>
    </nav>
{/if}
