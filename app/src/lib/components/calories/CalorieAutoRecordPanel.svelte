<script lang="ts">
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { inputClass } from "#lib/components/ui/styles.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import {
        menuFrameClass,
        menuBlueItemClass,
        menuDangerItemClass,
    } from "#lib/components/ui/styles.ts";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";

    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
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

    type Item = Pick<RouterOutputs["calories"]["items"][number], "id" | "name">;
    type AutoRecord = RouterOutputs["calories"]["autoRecords"][number];
    type AutoRecordInput = RouterInputs["calories"]["createAutoRecord"];
    interface Props {
        items: Item[];
        autoRecords: AutoRecord[];
        onCreate: (input: AutoRecordInput) => unknown;
        onUpdate: (
            input: RouterInputs["calories"]["updateAutoRecord"],
        ) => unknown;
        onDelete: (
            autoRecordId: RouterInputs["calories"]["deleteAutoRecord"]["autoRecordId"],
        ) => unknown;
        onRefresh?: () => Promise<boolean>;
    }

    let {
        items,
        autoRecords,
        onCreate,
        onUpdate,
        onDelete,
        onRefresh = () => Promise.resolve(true),
    }: Props = $props();
    let editing = $state<AutoRecord | undefined>();
    let deleteTarget = $state<AutoRecord | undefined>();
    let openMenuId = $state<number | undefined>();
    let session = $state(Symbol());
    let pending = $state(0);
    let deleting = $state<symbol | undefined>();
    const updates = createKeyedQueue();
    const markLatest = createLatestTracker();
    let dispatching = false;

    let timeOfDay = $state("");
    let itemName = $state("");
    const DEFAULT_QUANTITY = "1";
    let quantity = $state(DEFAULT_QUANTITY);

    function tzOffsetMinutes(): number {
        return getUtcOffsetMinutes();
    }

    function resetForm() {
        session = Symbol();
        editing = undefined;
        timeOfDay = "";
        itemName = "";
        quantity = DEFAULT_QUANTITY;
    }

    function edit(autoRecord: AutoRecord) {
        session = Symbol();
        openMenuId = undefined;
        editing = autoRecord;
        timeOfDay = autoRecord.timeOfDay;
        itemName = autoRecord.itemName;
        quantity = String(autoRecord.quantity);
    }

    async function toggle(autoRecord: AutoRecord) {
        markLatest(autoRecord.id);
        unsaved = unsaved.filter(
            (entry) => entry.value.submitted.editing?.id !== autoRecord.id,
        );
        await updates(autoRecord.id, () =>
            onUpdate({
                autoRecordId: autoRecord.id,
                timeOfDay: autoRecord.timeOfDay,
                itemId: autoRecord.itemId,
                quantity: autoRecord.quantity,
                enabled: !autoRecord.enabled,
                tzOffsetMinutes: tzOffsetMinutes(),
            }),
        );
    }

    function formSnapshot() {
        return JSON.stringify([editing?.id, timeOfDay, itemName, quantity]);
    }

    function formVersion(): FormVersion {
        return { session, snapshot: formSnapshot() };
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        const item = items.find((candidate) => candidate.name === itemName);
        const numericQuantity = Number(quantity);
        if (
            dispatching ||
            !item ||
            !Number.isInteger(numericQuantity) ||
            numericQuantity < 0
        )
            return;
        const input = {
            timeOfDay: timeOfDay,
            itemId: item.id,
            quantity: numericQuantity,
            enabled: editing?.enabled ?? true,
            tzOffsetMinutes: tzOffsetMinutes(),
        };
        const before = formVersion();
        const resent =
            restored && sameForm(restored.version, before)
                ? restored.job
                : undefined;
        restored = undefined;
        const job = resent ?? {
            submitted: { editing, timeOfDay, itemName, quantity },
            input,
            knownIds: new Set(autoRecords.map((autoRecord) => autoRecord.id)),
        };
        dispatching = true;
        if (resent && resent.submitted.editing === undefined) {
            const created = await createdAlready(resent);
            if (created !== false) {
                dispatching = false;
                if (created && sameForm(before, formVersion())) resetForm();
                return;
            }
        }
        await send(job, () => {
            dispatching = false;
            if (!sameForm(before, formVersion())) return undefined;
            resetForm();
            return formVersion();
        });
    }

    type Job = {
        submitted: {
            editing: AutoRecord | undefined;
            timeOfDay: string;
            itemName: string;
            quantity: string;
        };
        input: AutoRecordInput;
        knownIds: ReadonlySet<number>;
    };
    let unsaved = $state<UnsavedEntry<Job>[]>([]);
    let restored: { version: FormVersion; job: Job } | undefined;

    function createdAlready(job: Job) {
        return findCreated(
            onRefresh,
            () => autoRecords,
            job.knownIds,
            (autoRecord) =>
                autoRecord.itemId === job.input.itemId &&
                autoRecord.timeOfDay === job.input.timeOfDay &&
                autoRecord.quantity === job.input.quantity,
        );
    }

    async function send(job: Job, clear?: () => FormVersion | undefined) {
        const autoRecordId = job.submitted.editing?.id;
        let isLatest = () => true;
        if (autoRecordId !== undefined) {
            isLatest = markLatest(autoRecordId);
            unsaved = unsaved.filter(
                (entry) => entry.value.submitted.editing?.id !== autoRecordId,
            );
        }
        pending++;
        const saved = startRequest(() =>
            autoRecordId === undefined
                ? onCreate(job.input)
                : updates(autoRecordId, () =>
                      onUpdate({ autoRecordId, ...job.input }),
                  ),
        );
        const cleared =
            clear &&
            (await clearAfterSend(
                autoRecordId === undefined
                    ? "calories.createAutoRecord"
                    : "calories.updateAutoRecord",
                saved,
                clear,
            ));
        if (
            !(await saved) &&
            isLatest() &&
            !(autoRecordId === undefined && (await createdAlready(job)))
        ) {
            if (cleared && sameForm(cleared, formVersion())) restoreForm(job);
            else
                unsaved = addUnsaved(
                    unsaved,
                    `${job.submitted.timeOfDay} ${job.submitted.itemName}`,
                    job,
                );
        }
        pending--;
    }

    function restoreForm(job: Job) {
        session = Symbol();
        ({ editing, timeOfDay, itemName, quantity } = job.submitted);
        restored = { version: formVersion(), job };
    }

    async function retry(entry: UnsavedEntry<Job>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        if (entry.value.submitted.editing === undefined) {
            const created = await createdAlready(entry.value);
            if (created) return;
            if (created === undefined) {
                unsaved = addUnsaved(unsaved, entry.label, entry.value);
                return;
            }
        }
        void send(entry.value);
    }

    function restoreUnsaved(entry: UnsavedEntry<Job>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        restoreForm(entry.value);
    }

    const formBlank = $derived(
        editing === undefined &&
            !timeOfDay &&
            !itemName &&
            quantity === DEFAULT_QUANTITY,
    );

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
</script>

<section
    class="rounded border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    aria-labelledby="calorie-auto-records-title"
>
    <div class="mb-1 flex items-center gap-2">
        <h2
            id="calorie-auto-records-title"
            class="text-lg font-bold text-gray-800 dark:text-gray-100"
        >
            自動記録
        </h2>
        <BusyIndicator busy={pending > 0} label="自動記録を保存中" />
    </div>
    <CalorieUnsavedList
        entries={unsaved}
        canRestore={formBlank}
        onRetry={retry}
        onRestore={restoreUnsaved}
        onDismiss={(entry) => (unsaved = removeUnsaved(unsaved, entry.key))}
    />
    <p class="mb-3 text-sm text-gray-600 dark:text-gray-300">
        ONの設定は、毎日指定した時刻に記録を追加します。
    </p>

    {#snippet autoRecordForm()}
        <form
            class={editing === undefined
                ? "mb-4 grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)_4rem_auto]"
                : "grid gap-2"}
            onsubmit={submit}
        >
            <label class="sr-only" for="calorie-auto-time">時刻</label>
            <input
                id="calorie-auto-time"
                bind:value={timeOfDay}
                type="time"
                required
                class={inputClass}
            />
            <label class="sr-only" for="calorie-auto-item">品目</label>
            <input
                id="calorie-auto-item"
                bind:value={itemName}
                list="calorie-auto-item-options"
                required
                placeholder="品目"
                autocomplete="off"
                class={inputClass}
            />
            <datalist id="calorie-auto-item-options">
                {#each items as item (item.id)}<option value={item.name}
                    ></option>{/each}
            </datalist>
            <label class="sr-only" for="calorie-auto-quantity">数量</label>
            <input
                id="calorie-auto-quantity"
                bind:value={quantity}
                data-clean-value={DEFAULT_QUANTITY}
                required
                type="number"
                min="0"
                step="1"
                placeholder="数量"
                class={inputClass}
            />
            <button
                type="submit"
                class="cursor-pointer rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700"
            >
                {editing === undefined ? "追加" : "変更"}
            </button>
        </form>
    {/snippet}
    {#if editing !== undefined}
        <Dialog
            contentClass="p-6 pt-0"
            title="自動記録の編集"
            onClose={resetForm}
        >
            {@render autoRecordForm()}
        </Dialog>
    {:else}
        {@render autoRecordForm()}
    {/if}

    <table class="w-full table-fixed text-left text-sm">
        <colgroup>
            <col class="w-16" /><col /><col class="w-14" /><col
                class="w-14"
            /><col class="w-10" />
        </colgroup>
        <thead
            class="border-b border-gray-200 text-gray-600 dark:border-gray-700 dark:text-gray-300"
        >
            <tr>
                <th class="p-2 whitespace-nowrap">時刻</th><th
                    class="p-2 whitespace-nowrap"
                >
                    品目
                </th><th class="p-2 text-right whitespace-nowrap">数量</th><th
                    class="p-2 text-center whitespace-nowrap"
                >
                    ON
                </th><th class="p-2"></th>
            </tr>
        </thead>
        <tbody>
            {#each autoRecords as autoRecord (autoRecord.id)}
                <tr
                    class="border-b border-gray-200 text-gray-800 last:border-0 dark:border-gray-700 dark:text-gray-100"
                    data-testid="calorie-auto-record-row"
                >
                    <td class="p-2">{autoRecord.timeOfDay}</td>
                    <td class="truncate p-2" title={autoRecord.itemName}>
                        {autoRecord.itemName}
                    </td>
                    <td class="p-2 text-right">{autoRecord.quantity}</td>
                    <td class="p-2 text-center">
                        <input
                            type="checkbox"
                            checked={autoRecord.enabled}
                            onchange={() => toggle(autoRecord)}
                            aria-label={`${autoRecord.timeOfDay} ${autoRecord.itemName}の自動記録`}
                            data-testid="calorie-auto-record-enabled"
                            class="cursor-pointer"
                        />
                    </td>
                    <td class="p-2 text-right">
                        <div
                            class="relative"
                            data-auto-record-menu
                            use:menuBehavior={{
                                open: openMenuId === autoRecord.id,
                                onClose: () => (openMenuId = undefined),
                            }}
                        >
                            <button
                                type="button"
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === autoRecord.id
                                            ? undefined
                                            : autoRecord.id)}
                                class="cursor-pointer rounded px-1 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
                                data-testid="calorie-auto-record-menu-btn"
                                aria-label="自動記録の操作"
                                title="操作"
                            >
                                ⋯
                            </button>
                            {#if openMenuId === autoRecord.id}
                                <div
                                    class={menuFrameClass}
                                    data-menu-frame
                                    role="menu"
                                    data-testid="calorie-auto-record-menu"
                                >
                                    <button
                                        type="button"
                                        onclick={() => edit(autoRecord)}
                                        class={menuBlueItemClass}
                                        role="menuitem"
                                    >
                                        編集
                                    </button>
                                    <button
                                        type="button"
                                        onclick={() => {
                                            openMenuId = undefined;
                                            deleteTarget = { ...autoRecord };
                                        }}
                                        class={menuDangerItemClass}
                                        role="menuitem"
                                    >
                                        削除
                                    </button>
                                </div>
                            {/if}
                        </div>
                    </td>
                </tr>
            {:else}
                <tr>
                    <td
                        colspan="5"
                        class="p-4 text-center text-gray-400 dark:text-gray-500"
                    >
                        自動記録の設定はありません
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</section>

<ConfirmDialog
    open={deleteTarget !== undefined}
    title="自動記録の削除"
    message={deleteTarget
        ? `${deleteTarget.timeOfDay}の「${deleteTarget.itemName}」の自動記録を削除しますか？追加済みの記録は残ります。`
        : ""}
    confirmLabel="削除"
    variant="danger"
    confirmDisabled={deleting !== undefined}
    onConfirm={confirmDelete}
    onCancel={() => (deleteTarget = undefined)}
/>
