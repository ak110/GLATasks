<script lang="ts">
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { inputClass } from "#lib/components/ui/styles.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import {
        menuFrameClass,
        menuBlueItemClass,
        menuDangerItemClass,
    } from "#lib/components/ui/styles.ts";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import CalorieFilterStatus from "./CalorieFilterStatus.svelte";
    import CalorieUnsavedList from "./CalorieUnsavedList.svelte";
    import {
        addUnsaved,
        createLatestTracker,
        findCreated,
        removeUnsaved,
        type UnsavedEntry,
    } from "./unsaved.ts";
    import { createKeyedQueue } from "./keyed-queue.ts";
    import {
        clearAfterSend,
        sameForm,
        startRequest,
        type FormVersion,
    } from "./send-first.ts";

    type Item = RouterOutputs["calories"]["items"][number];
    type ItemInput = RouterInputs["calories"]["createItem"];
    interface Props {
        items: Item[];
        onCreate: (input: ItemInput) => unknown;
        onUpdate: (input: RouterInputs["calories"]["updateItem"]) => unknown;
        onDelete: (
            itemId: RouterInputs["calories"]["deleteItem"]["itemId"],
        ) => unknown;
        addName?: string;
        filterKeywords: string[];
        onClearFilter: () => void;
        onRefresh?: () => Promise<boolean>;
    }

    let {
        items,
        onCreate,
        onUpdate,
        onDelete,
        addName = $bindable(""),
        filterKeywords,
        onClearFilter,
        onRefresh = () => Promise.resolve(true),
    }: Props = $props();
    let editingId = $state<number | undefined>();
    let openMenuId = $state<number | undefined>();
    let session = $state(Symbol());
    let pending = $state(0);
    let deleting = $state<symbol | undefined>();
    type Submitted = {
        itemId: number | undefined;
        name: string;
        kcal: string;
        note: string;
        knownIds: ReadonlySet<number>;
    };
    let unsaved = $state<UnsavedEntry<Submitted>[]>([]);
    const updates = createKeyedQueue();
    const markLatest = createLatestTracker();

    let deleteTarget = $state<Item | undefined>();
    let editName = $state("");
    const name = $derived(editingId === undefined ? addName : editName);
    let kcal = $state("");
    let note = $state("");
    const visibleItems = $derived(
        items.filter((item) => {
            const itemName = item.name.toLowerCase();
            const itemNote = item.note.toLowerCase();
            return filterKeywords.every((keyword) => {
                const lowered = keyword.toLowerCase();
                return itemName.includes(lowered) || itemNote.includes(lowered);
            });
        }),
    );

    function usageText(item: Item): string | undefined {
        const counts = {
            records: item.recordCount,
            autoRecords: item.autoRecordCount,
        };
        if (!counts || (counts.records === 0 && counts.autoRecords === 0))
            return undefined;
        const parts = [
            counts.records > 0 ? `記録${counts.records}件` : "",
            counts.autoRecords > 0 ? `自動記録${counts.autoRecords}件` : "",
        ].filter(Boolean);
        return `${parts.join("・")}で使用中`;
    }

    async function confirmDelete() {
        if (!deleteTarget || deleting) return;
        const target = deleteTarget;
        const request = Symbol();
        deleting = request;
        try {
            await onDelete(target.id);
            if (deleteTarget === target) deleteTarget = undefined;
        } finally {
            if (deleting === request) deleting = undefined;
        }
    }

    function clearForm() {
        session = Symbol();
        editingId = undefined;
        addName = "";
        editName = "";
        kcal = "";
        note = "";
    }

    function setName(value: string) {
        if (editingId === undefined) addName = value;
        else editName = value;
    }

    function edit(item: Item) {
        session = Symbol();
        openMenuId = undefined;
        editingId = item.id;
        addName = "";
        editName = item.name;
        kcal = String(item.kcal);
        note = item.note;
    }

    function formSnapshot() {
        return JSON.stringify([editingId, name, kcal, note]);
    }

    function formVersion(): FormVersion {
        return { session, snapshot: formSnapshot() };
    }

    function restore(submitted: Submitted) {
        session = Symbol();
        editingId = submitted.itemId;
        if (submitted.itemId === undefined) addName = submitted.name;
        else editName = submitted.name;
        kcal = submitted.kcal;
        note = submitted.note;
        restored = { version: formVersion(), submitted };
    }

    let restored: { version: FormVersion; submitted: Submitted } | undefined;

    function createdAlready(submitted: Submitted) {
        return findCreated(
            onRefresh,
            () => items,
            submitted.knownIds,
            (item) => item.name === submitted.name.trim(),
        );
    }

    let dispatching = false;

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (
            dispatching ||
            !name.trim() ||
            !Number.isInteger(Number(kcal)) ||
            Number(kcal) <= 0
        )
            return;
        const before = formVersion();
        const resent =
            restored && sameForm(restored.version, before)
                ? restored.submitted
                : undefined;
        restored = undefined;
        const submitted = resent ?? {
            itemId: editingId,
            name,
            kcal,
            note,
            knownIds: new Set(items.map((item) => item.id)),
        };
        dispatching = true;
        if (resent?.itemId === undefined && resent) {
            const created = await createdAlready(resent);
            if (created !== false) {
                dispatching = false;
                if (created && sameForm(before, formVersion())) clearForm();
                return;
            }
        }
        await send(submitted, () => {
            dispatching = false;
            if (!sameForm(before, formVersion())) return undefined;
            clearForm();
            return formVersion();
        });
    }

    async function send(
        submitted: Submitted,
        clear?: () => FormVersion | undefined,
    ) {
        const input = {
            name: submitted.name,
            kcal: Number(submitted.kcal),
            note: submitted.note,
        };
        const itemId = submitted.itemId;
        let isLatest = () => true;
        if (itemId !== undefined) {
            isLatest = markLatest(itemId);
            unsaved = unsaved.filter((entry) => entry.value.itemId !== itemId);
        }
        pending++;
        const saved = startRequest(() =>
            itemId === undefined
                ? onCreate(input)
                : updates(itemId, () => onUpdate({ itemId, ...input })),
        );
        const cleared =
            clear &&
            (await clearAfterSend(
                itemId === undefined
                    ? "calories.createItem"
                    : "calories.updateItem",
                saved,
                clear,
            ));
        if (
            !(await saved) &&
            isLatest() &&
            !(itemId === undefined && (await createdAlready(submitted)))
        ) {
            if (cleared && sameForm(cleared, formVersion())) restore(submitted);
            else unsaved = addUnsaved(unsaved, submitted.name, submitted);
        }
        pending--;
    }

    async function retry(entry: UnsavedEntry<Submitted>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        if (entry.value.itemId === undefined) {
            const created = await createdAlready(entry.value);
            if (created) return;
            if (created === undefined) {
                unsaved = addUnsaved(unsaved, entry.label, entry.value);
                return;
            }
        }
        void send(entry.value);
    }

    function restoreUnsaved(entry: UnsavedEntry<Submitted>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        restore(entry.value);
    }

    const formBlank = $derived(
        editingId === undefined && !name && !kcal && !note,
    );
</script>

<section
    class="rounded border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    aria-labelledby="calorie-items-title"
>
    <div class="mb-3 flex items-center gap-2">
        <h2
            id="calorie-items-title"
            class="text-lg font-bold text-gray-800 dark:text-gray-100"
        >
            品目
        </h2>
        <BusyIndicator busy={pending > 0} label="品目を保存中" />
    </div>
    <CalorieUnsavedList
        entries={unsaved}
        canRestore={formBlank}
        onRetry={retry}
        onRestore={restoreUnsaved}
        onDismiss={(entry) => (unsaved = removeUnsaved(unsaved, entry.key))}
    />
    {#snippet nameInput()}
        <input
            id="calorie-item-name"
            bind:value={() => name, setName}
            required
            maxlength="255"
            placeholder="品目名"
            class={inputClass}
        />
    {/snippet}
    {#snippet kcalInput()}
        <input
            id="calorie-item-kcal"
            bind:value={kcal}
            required
            type="number"
            min="1"
            step="1"
            placeholder="kcal"
            class={inputClass}
        />
    {/snippet}
    {#snippet noteInput()}
        <input
            id="calorie-item-note"
            bind:value={note}
            maxlength="10000"
            placeholder="備考"
            class={inputClass}
        />
    {/snippet}

    {#if editingId === undefined}
        <form
            class="mb-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_4rem_5rem_auto]"
            onsubmit={submit}
        >
            <label class="sr-only" for="calorie-item-name">品目名</label>
            {@render nameInput()}
            <label class="sr-only" for="calorie-item-kcal">kcal</label>
            {@render kcalInput()}
            <label class="sr-only" for="calorie-item-note">備考</label>
            {@render noteInput()}
            <div class="flex gap-1">
                <button
                    type="submit"
                    class="cursor-pointer rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700"
                >
                    追加
                </button>
            </div>
        </form>
    {:else}
        <Dialog contentClass="p-6 pt-0" title="品目の編集" onClose={clearForm}>
            <form class="@container" onsubmit={submit}>
                <div
                    class="grid gap-3 @sm:grid-cols-[4rem_minmax(0,1fr)] @sm:items-center"
                >
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-item-name"
                            class="text-sm font-medium text-gray-700 dark:text-gray-200"
                        >
                            品目名
                        </label>
                        {@render nameInput()}
                    </div>
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-item-kcal"
                            class="text-sm font-medium text-gray-700 dark:text-gray-200"
                        >
                            kcal
                        </label>
                        {@render kcalInput()}
                    </div>
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-item-note"
                            class="text-sm font-medium text-gray-700 dark:text-gray-200"
                        >
                            備考
                        </label>
                        {@render noteInput()}
                    </div>
                </div>
                <div class="mt-5 flex justify-end">
                    <button
                        type="submit"
                        class="cursor-pointer rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700"
                    >
                        変更
                    </button>
                </div>
            </form>
        </Dialog>
    {/if}

    <!-- 横スクロールの要素で囲むと、最後の行の「⋯」メニューが表の下端で切り取られるため囲まない -->
    <CalorieFilterStatus keywords={filterKeywords} onClear={onClearFilter} />
    <table class="w-full table-fixed text-left text-sm">
        <colgroup>
            <col /><col class="w-16" /><col class="w-20" /><col class="w-10" />
        </colgroup>
        <thead
            class="border-b border-gray-200 text-gray-600 dark:border-gray-700 dark:text-gray-300"
        >
            <tr>
                <th class="p-2">品目</th><th class="p-2 text-right">kcal</th><th
                    class="p-2"
                >
                    備考
                </th><th class="p-2"></th>
            </tr>
        </thead>
        <tbody>
            {#each visibleItems as item (item.id)}
                <tr
                    class="border-b border-gray-200 text-gray-800 last:border-0 dark:border-gray-700 dark:text-gray-100"
                    data-testid="calorie-item-row"
                >
                    <td class="truncate p-2" title={item.name}>{item.name}</td>
                    <td class="p-2 text-right">{item.kcal}</td>
                    <td
                        class="truncate p-2 text-gray-600 dark:text-gray-300"
                        title={item.note}
                    >
                        {item.note}
                    </td>
                    <td class="p-2 text-right">
                        <div
                            class="relative"
                            data-item-menu
                            use:menuBehavior={{
                                open: openMenuId === item.id,
                                onClose: () => (openMenuId = undefined),
                            }}
                        >
                            <button
                                type="button"
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === item.id
                                            ? undefined
                                            : item.id)}
                                class="cursor-pointer rounded px-1 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
                                data-testid="calorie-item-menu-btn"
                                aria-label="品目の操作"
                                title="操作"
                            >
                                ⋯
                            </button>
                            {#if openMenuId === item.id}
                                {@const inUse = usageText(item)}
                                <div
                                    class={menuFrameClass}
                                    data-menu-frame
                                    role="menu"
                                    data-testid="calorie-item-menu"
                                >
                                    <button
                                        type="button"
                                        onclick={() => edit(item)}
                                        class={menuBlueItemClass}
                                        role="menuitem"
                                    >
                                        編集
                                    </button>
                                    <button
                                        type="button"
                                        disabled={inUse !== undefined}
                                        onclick={() => {
                                            openMenuId = undefined;
                                            deleteTarget = { ...item };
                                        }}
                                        class={menuDangerItemClass}
                                        role="menuitem"
                                    >
                                        削除{#if inUse}<span
                                                class="block text-xs"
                                            >
                                                {inUse}
                                            </span>{/if}
                                    </button>
                                </div>
                            {/if}
                        </div>
                    </td>
                </tr>
            {:else}
                <tr>
                    <td
                        colspan="4"
                        class="p-4 text-center text-gray-400 dark:text-gray-500"
                    >
                        {items.length === 0
                            ? "品目がありません"
                            : "該当する品目はありません"}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</section>

<ConfirmDialog
    open={deleteTarget !== undefined}
    title="品目の削除"
    message={deleteTarget ? `「${deleteTarget.name}」を削除しますか？` : ""}
    confirmLabel="削除"
    variant="danger"
    confirmDisabled={deleting !== undefined}
    onConfirm={confirmDelete}
    onCancel={() => (deleteTarget = undefined)}
/>
