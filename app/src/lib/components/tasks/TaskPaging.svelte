<script lang="ts">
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
        class="flex shrink-0 flex-wrap items-center justify-center gap-3 p-2 text-gray-800 dark:text-gray-100"
    >
        <Button
            variant="secondary"
            disabled={data.page === 0}
            onclick={() => onPage(data.page - 1)}
        >
            前のページ
        </Button>
        <span role="status">{data.page + 1} / {pageCount}</span>
        <Button
            variant="secondary"
            disabled={data.page + 1 >= pageCount}
            onclick={() => onPage(data.page + 1)}
        >
            次のページ
        </Button>
        <form class="flex items-center gap-2" onsubmit={jump}>
            <input
                type="number"
                name="page"
                aria-label="ページ番号"
                class="w-20 rounded border border-gray-300 bg-white px-2 py-1 dark:border-gray-600 dark:bg-gray-800"
                min="1"
                max={pageCount}
                value={data.page + 1}
                required
            />
            <Button type="submit" variant="secondary">移動</Button>
        </form>
    </nav>
{/if}
