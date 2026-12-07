<script lang="ts">
    import type { ActionData, PageData } from "./$types";

    interface Props {
        data: PageData;
        form: ActionData;
    }

    let { data, form }: Props = $props();
    const defaultText = $derived(data.initialText);
    const addedListTitle = $derived.by(() => {
        const added = form && "added" in form ? form.added : undefined;
        if (!added) return undefined;
        return data.lists.find((list) => list.id === added.listId)?.title ?? "";
    });
</script>

<svelte:head>
    <title>タスクを追加 - GLATasks</title>
</svelte:head>

<div class="flex min-h-screen items-center justify-center bg-gray-100 p-4">
    <div class="w-full max-w-lg rounded-lg bg-white p-6 shadow">
        <h1 class="mb-4 font-bold text-gray-800">タスクを追加</h1>
        {#if form?.error}
            <p class="mb-4 rounded bg-red-100 p-3 text-red-700">
                {form.error}
            </p>
        {/if}
        {#if addedListTitle !== undefined}
            <p
                class="mb-4 rounded bg-green-100 p-3 text-green-800"
                role="status"
                data-testid="ingest-added"
            >
                {addedListTitle
                    ? `「${addedListTitle}」にタスクを追加しました。`
                    : "タスクを追加しました。"}
            </p>
        {:else}
            <form method="POST">
                <div class="mb-4">
                    <label
                        class="mb-1 block cursor-pointer font-medium text-gray-700"
                        for="text"
                    >
                        内容
                    </label>
                    <textarea
                        id="text"
                        name="text"
                        rows={5}
                        required
                        value={defaultText}
                        class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none"
                    ></textarea>
                </div>
                <div class="mb-4">
                    <label
                        class="mb-1 block cursor-pointer font-medium text-gray-700"
                        for="list_id"
                    >
                        リスト
                    </label>
                    <select
                        id="list_id"
                        name="list_id"
                        required
                        class="w-full rounded border border-gray-200 px-3 py-2 focus:border-blue-500 focus:outline-none"
                    >
                        {#each data.lists as list (list.id)}
                            <option value={list.id}>{list.title}</option>
                        {/each}
                    </select>
                </div>
                <div class="flex justify-end">
                    <button
                        type="submit"
                        class="cursor-pointer rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                    >
                        追加
                    </button>
                </div>
            </form>
        {/if}
    </div>
</div>
