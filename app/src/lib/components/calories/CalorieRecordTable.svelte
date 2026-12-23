<script lang="ts">
    import { MAX_CALORIE_WINDOW_OFFSET } from "#lib/schemas.ts";
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { grayButtonClass, inputClass } from "#lib/components/ui/styles.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import {
        menuFrameClass,
        menuBlueItemClass,
        menuDangerItemClass,
    } from "#lib/components/ui/styles.ts";
    import { formatLocalMinute, pad2 } from "#lib/date-time.ts";
    import { getUtcOffsetMinutes } from "#lib/date-time.ts";
    import { onMount } from "svelte";

    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import { startMinuteTicker } from "#lib/client/minute-ticker.ts";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import CalorieUnsavedList from "./CalorieUnsavedList.svelte";
    import {
        addUnsaved,
        createLatestTracker,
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
    import UnsentIcon from "#lib/components/ui/UnsentIcon.svelte";
    import CalorieFilterStatus from "./CalorieFilterStatus.svelte";

    const periodButtonClass =
        "cursor-pointer rounded bg-gray-100 px-3 py-1.5 text-base text-gray-600 hover:bg-gray-200 disabled:cursor-default disabled:opacity-40 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600";

    type Item = Pick<
        RouterOutputs["calories"]["items"][number],
        "id" | "name" | "kcal"
    >;
    type RecordRow = RouterOutputs["calories"]["records"]["records"][number];
    type RecordInput = RouterInputs["calories"]["createRecord"];
    interface Props {
        items: Item[];
        records: RecordRow[];
        unsentIds?: ReadonlySet<number>;
        windowOffset: number;
        period: RouterOutputs["calories"]["records"]["period"];
        loadingPeriod?: boolean;
        onWindowChange: (
            offset: NonNullable<
                RouterInputs["calories"]["records"]["windowOffset"]
            >,
        ) => void;
        onCreate: (input: RecordInput) => unknown;
        onUpdate: (
            input: RouterInputs["calories"]["updateRecord"],
            previous: { record: RecordRow; openedAt: number },
        ) => unknown;
        onDelete: (record: RecordRow) => void;
        addItemName?: string;
        filterKeywords: string[];
        onClearFilter: () => void;
    }

    let {
        items,
        records,
        unsentIds,
        windowOffset,
        period,
        loadingPeriod = false,
        onWindowChange,
        onCreate,
        onUpdate,
        onDelete,
        addItemName = $bindable(""),
        filterKeywords,
        onClearFilter,
    }: Props = $props();
    type Editing = {
        session: symbol;
        record: RecordRow;
        openedAt: number;
        keepTemporary: boolean;
    };
    type FormState =
        | { kind: "add"; session: symbol; keepTemporary: boolean }
        | (Editing & { kind: "edit" })
        | (Editing & {
              kind: "temporary";
              conversion: { itemKcal: number; quantity: number; kcal: number };
          })
        | (Editing & {
              kind: "regular";
              conversion: {
                  item: Item;
                  previousKcal: number;
                  quantity: number;
              };
          });
    let form = $state<FormState>({
        kind: "add",
        session: Symbol(),
        keepTemporary: false,
    });
    const editingId = $derived(
        form.kind === "add" ? undefined : form.record.id,
    );
    const keepTemporary = $derived(form.keepTemporary);
    const conversion = $derived(
        form.kind === "temporary" ? form.conversion : undefined,
    );
    const regularConversion = $derived(
        form.kind === "regular" ? form.conversion : undefined,
    );
    let pending = $state(0);
    let openMenuId = $state<number | undefined>();
    const DEFAULT_QUANTITY = "1";
    let consumedAt = $state(formatLocalMinute(new Date()));
    let consumedAtEdited = $state(false);
    let editItemName = $state("");
    const itemName = $derived(
        editingId === undefined ? addItemName : editItemName,
    );
    let quantity = $state(DEFAULT_QUANTITY);
    let editForm = $state<HTMLFormElement | undefined>();
    const visibleRecords = $derived(
        records.filter((record) => {
            const name = record.itemName.toLowerCase();
            return filterKeywords.every((keyword) =>
                name.includes(keyword.toLowerCase()),
            );
        }),
    );
    const matchedItem = $derived(
        items.find((item) => item.name === itemName.trim()),
    );
    const temporary = $derived(
        itemName.trim() !== "" && (keepTemporary || matchedItem === undefined),
    );
    const convertible = $derived(!keepTemporary && matchedItem !== undefined);
    const quantityLabel = $derived(temporary ? "kcal" : "数量");

    onMount(() =>
        startMinuteTicker(() => {
            if (editingId === undefined && !consumedAtEdited)
                consumedAt = formatLocalMinute(new Date());
        }),
    );

    function formatLocalMonthDay(date: Date): string {
        return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
    }

    function formatLocalTime(date: Date): string {
        return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    }

    function resetForm() {
        form = { kind: "add", session: Symbol(), keepTemporary: false };
        consumedAt = formatLocalMinute(new Date());
        consumedAtEdited = false;
        addItemName = "";
        editItemName = "";
        quantity = DEFAULT_QUANTITY;
    }

    function setItemName(value: string) {
        if (editingId === undefined) addItemName = value;
        else editItemName = value;
    }

    function edit(record: RecordRow) {
        openMenuId = undefined;
        form = {
            kind: "edit",
            session: Symbol(),
            record,
            openedAt: Date.now(),
            keepTemporary: record.temporary,
        };
        consumedAt = formatLocalMinute(new Date(record.consumedAt));
        addItemName = "";
        editItemName = record.itemName;
        quantity = String(record.quantity);
    }

    function copy(record: RecordRow) {
        openMenuId = undefined;
        form = {
            kind: "add",
            session: Symbol(),
            keepTemporary: record.temporary,
        };
        consumedAt = formatLocalMinute(new Date());
        addItemName = record.itemName;
        quantity = String(record.quantity);
    }

    function remove(record: RecordRow) {
        openMenuId = undefined;
        onDelete(record);
    }

    function parseQuantity(): number | undefined {
        const value = Number(quantity);
        return Number.isInteger(value) && value >= 0 ? value : undefined;
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        const name = itemName.trim();
        const numericQuantity = parseQuantity();
        const target = temporary
            ? { temporaryName: name }
            : matchedItem && { itemId: matchedItem.id };
        if (name === "" || !target || numericQuantity === undefined) return;
        const input = {
            consumedAt: consumedAt,
            ...target,
            quantity: numericQuantity,
            tzOffsetMinutes: getUtcOffsetMinutes(),
        };
        await saveRecord(input);
    }

    function formVersion(): FormVersion {
        return { session: form.session, snapshot: snapshot() };
    }

    function snapshot() {
        return JSON.stringify([
            form,
            consumedAtEdited ? consumedAt : "",
            itemName,
            quantity,
        ]);
    }

    type Submitted = {
        record: RecordRow | undefined;
        openedAt: number;
        keepTemporary: boolean;
        consumedAt: string;
        consumedAtEdited: boolean;
        itemName: string;
        quantity: string;
    };

    function restore(job: Job) {
        const { submitted } = job;
        const session = Symbol();
        form =
            submitted.record === undefined
                ? {
                      kind: "add",
                      session,
                      keepTemporary: submitted.keepTemporary,
                  }
                : {
                      kind: "edit",
                      session,
                      record: submitted.record,
                      openedAt: submitted.openedAt,
                      keepTemporary: submitted.keepTemporary,
                  };
        consumedAt = submitted.consumedAt;
        consumedAtEdited = submitted.consumedAtEdited;
        if (submitted.record === undefined) addItemName = submitted.itemName;
        else editItemName = submitted.itemName;
        quantity = submitted.quantity;
        restored = { version: formVersion(), job };
    }

    let restored: { version: FormVersion; job: Job } | undefined;

    let dispatching = false;

    async function saveRecord(input: RecordInput) {
        if (dispatching) return;
        const before = formVersion();
        const resent =
            restored && sameForm(restored.version, before)
                ? restored.job
                : undefined;
        restored = undefined;
        const job = resent ?? {
            submitted: {
                record: form.kind === "add" ? undefined : form.record,
                openedAt: form.kind === "add" ? Date.now() : form.openedAt,
                keepTemporary: form.keepTemporary,
                consumedAt,
                consumedAtEdited,
                itemName,
                quantity,
            },
            input:
                editingId === undefined
                    ? { ...input, requestId: crypto.randomUUID() }
                    : input,
        };
        dispatching = true;
        await send(job, () => {
            dispatching = false;
            if (!sameForm(before, formVersion())) return undefined;
            resetForm();
            return formVersion();
        });
    }

    type Job = {
        submitted: Submitted;
        input: RecordInput;
    };
    let unsaved = $state<UnsavedEntry<Job>[]>([]);
    const updates = createKeyedQueue();
    const markLatest = createLatestTracker();

    async function send(job: Job, clear?: () => FormVersion | undefined) {
        const { record } = job.submitted;
        const recordId = record?.id;
        let isLatest = () => true;
        if (recordId !== undefined) {
            isLatest = markLatest(recordId);
            unsaved = unsaved.filter(
                (entry) => entry.value.submitted.record?.id !== recordId,
            );
        }
        pending++;
        const saved = startRequest(() =>
            record === undefined
                ? onCreate(job.input)
                : updates(record.id, () =>
                      onUpdate(
                          { recordId: record.id, ...job.input },
                          { record, openedAt: job.submitted.openedAt },
                      ),
                  ),
        );
        const cleared =
            clear &&
            (await clearAfterSend(
                recordId === undefined
                    ? "calories.createRecord"
                    : "calories.updateRecord",
                saved,
                clear,
            ));
        if (!(await saved) && isLatest()) {
            if (cleared && sameForm(cleared, formVersion())) restore(job);
            else
                unsaved = addUnsaved(
                    unsaved,
                    job.submitted.itemName.trim(),
                    job,
                );
        }
        pending--;
    }

    function retry(entry: UnsavedEntry<Job>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        void send(entry.value);
    }

    function restoreUnsaved(entry: UnsavedEntry<Job>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        restore(entry.value);
    }

    const formBlank = $derived(
        form.kind === "add" &&
            !form.keepTemporary &&
            !consumedAtEdited &&
            !addItemName &&
            quantity === DEFAULT_QUANTITY,
    );

    function cancelConversion() {
        if (form.kind === "temporary" || form.kind === "regular") {
            form = {
                kind: "edit",
                session: form.session,
                record: form.record,
                openedAt: form.openedAt,
                keepTemporary: form.keepTemporary,
            };
        }
    }

    function requestConversion() {
        const numericQuantity = parseQuantity();
        if (
            !editForm?.reportValidity() ||
            !matchedItem ||
            numericQuantity === undefined
        )
            return;
        if (form.kind === "add") return;
        form = {
            ...form,
            kind: "temporary",
            conversion: {
                itemKcal: matchedItem.kcal,
                quantity: numericQuantity,
                kcal: matchedItem.kcal * numericQuantity,
            },
        };
    }

    async function confirmConversion() {
        if (!conversion || editingId === undefined) return;
        await saveRecord({
            consumedAt: consumedAt,
            temporaryName: itemName.trim(),
            quantity: conversion.kcal,
            tzOffsetMinutes: getUtcOffsetMinutes(),
        });
    }

    function requestRegularConversion() {
        const kcal = parseQuantity();
        if (!editForm?.reportValidity() || !matchedItem || kcal === undefined)
            return;
        if (form.kind === "add") return;
        form = {
            ...form,
            kind: "regular",
            conversion: {
                item: matchedItem,
                previousKcal: kcal,
                quantity: 1,
            },
        };
    }

    async function confirmRegularConversion(event: SubmitEvent) {
        event.preventDefault();
        if (!regularConversion || editingId === undefined) return;
        await saveRecord({
            consumedAt,
            itemId: regularConversion.item.id,
            quantity: regularConversion.quantity,
            tzOffsetMinutes: getUtcOffsetMinutes(),
        });
    }
</script>

<section
    class="rounded border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    aria-labelledby="calorie-records-title"
>
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
            <h2
                id="calorie-records-title"
                class="text-lg font-bold text-gray-800 dark:text-gray-100"
            >
                記録
            </h2>
            <BusyIndicator
                busy={pending > 0 || loadingPeriod}
                label={pending > 0 ? "記録を保存中" : "記録を取得中"}
            />
        </div>
        <div class="flex flex-wrap items-center gap-2">
            <span
                class="text-sm whitespace-nowrap text-gray-600 dark:text-gray-300"
                data-testid="calorie-record-period"
            >
                {period.startDate}〜{period.endDate}
            </span>
            <div class="flex gap-1">
                <button
                    type="button"
                    disabled={windowOffset === MAX_CALORIE_WINDOW_OFFSET}
                    onclick={() => onWindowChange(windowOffset + 1)}
                    class={periodButtonClass}
                >
                    前の30日
                </button>
                <button
                    type="button"
                    disabled={windowOffset === 0}
                    onclick={() => onWindowChange(windowOffset - 1)}
                    class={periodButtonClass}
                >
                    次の30日
                </button>
            </div>
        </div>
    </div>
    <CalorieUnsavedList
        entries={unsaved}
        canRestore={formBlank}
        onRetry={retry}
        onRestore={restoreUnsaved}
        onDismiss={(entry) => (unsaved = removeUnsaved(unsaved, entry.key))}
    />

    {#snippet datetimeInput()}
        <input
            id="calorie-record-datetime"
            bind:value={consumedAt}
            oninput={() => (consumedAtEdited = true)}
            data-clean-value={consumedAtEdited ? undefined : consumedAt}
            required
            pattern={"[0-9]{4}/[0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2}"}
            placeholder="yyyy/MM/dd HH:mm"
            class={inputClass}
        />
    {/snippet}
    {#snippet itemInput()}
        <input
            id="calorie-record-item"
            bind:value={() => itemName, setItemName}
            data-clean-value={editingId === undefined ? addItemName : undefined}
            list="calorie-item-options"
            required
            maxlength="255"
            placeholder="品目"
            autocomplete="off"
            class={inputClass}
        />
        <datalist id="calorie-item-options">
            {#each items as item (item.id)}<option value={item.name}
                ></option>{/each}
        </datalist>
    {/snippet}
    {#snippet quantityInput()}
        <input
            id="calorie-record-quantity"
            bind:value={quantity}
            data-clean-value={DEFAULT_QUANTITY}
            required
            type="number"
            min="0"
            step="1"
            placeholder={quantityLabel}
            class={inputClass}
        />
    {/snippet}
    {#snippet temporaryNotice(inDialog: boolean)}
        <p
            class="text-base text-gray-600 dark:text-gray-300"
            data-testid="calorie-record-temporary-notice"
        >
            {inDialog
                ? "一時項目として記録します（品目表には登録しません）。"
                : "一時項目として記録します。数量の欄にはkcalを入力してください。"}
        </p>
    {/snippet}

    {#if editingId === undefined}
        <form
            class="mb-4 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_4rem_auto]"
            onsubmit={submit}
        >
            <label class="sr-only" for="calorie-record-datetime">日時</label>
            {@render datetimeInput()}
            <label class="sr-only" for="calorie-record-item">品目</label>
            {@render itemInput()}
            <label class="sr-only" for="calorie-record-quantity">
                {quantityLabel}
            </label>
            {@render quantityInput()}
            <div class="flex gap-1">
                <button
                    type="submit"
                    class="cursor-pointer rounded bg-blue-600 px-3 py-1.5 text-base text-white hover:bg-blue-700"
                >
                    追加
                </button>
                <button
                    type="button"
                    onclick={resetForm}
                    class={grayButtonClass}
                >
                    取消
                </button>
            </div>
            {#if temporary}
                <div class="sm:col-span-4">
                    {@render temporaryNotice(false)}
                </div>
            {/if}
        </form>
    {:else}
        <Dialog contentClass="p-6 pt-0" title="記録の編集" onClose={resetForm}>
            <form bind:this={editForm} class="@container" onsubmit={submit}>
                <div
                    class="grid gap-3 @sm:grid-cols-[4rem_minmax(0,1fr)] @sm:items-center"
                >
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-record-datetime"
                            class="text-base font-medium text-gray-700 dark:text-gray-200"
                        >
                            日時
                        </label>
                        {@render datetimeInput()}
                    </div>
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-record-item"
                            class="text-base font-medium text-gray-700 dark:text-gray-200"
                        >
                            品目
                        </label>
                        {@render itemInput()}
                    </div>
                    <div class="grid gap-1 @sm:contents">
                        <label
                            for="calorie-record-quantity"
                            class="text-base font-medium text-gray-700 dark:text-gray-200"
                        >
                            {quantityLabel}
                        </label>
                        {@render quantityInput()}
                    </div>
                </div>
                {#if temporary}
                    <div class="mt-3">{@render temporaryNotice(true)}</div>
                    {#if keepTemporary && !matchedItem}
                        <p
                            class="mt-2 text-base text-gray-600 dark:text-gray-300"
                        >
                            通常項目に変換するには、品目表にある名前を選択してください。
                        </p>
                    {/if}
                {/if}
                <div class="mt-5 flex items-center gap-2">
                    {#if convertible}
                        <button
                            type="button"
                            onclick={requestConversion}
                            class={grayButtonClass}
                        >
                            一時項目に変換
                        </button>
                    {:else if keepTemporary && matchedItem}
                        <button
                            type="button"
                            onclick={requestRegularConversion}
                            class={grayButtonClass}
                        >
                            通常項目に変換
                        </button>
                    {/if}
                    <button
                        type="submit"
                        class="ml-auto cursor-pointer rounded bg-blue-600 px-3 py-1.5 text-base text-white hover:bg-blue-700"
                    >
                        変更
                    </button>
                </div>
            </form>
            <ConfirmDialog
                open={conversion !== undefined}
                title="一時項目への変換"
                message={conversion
                    ? `「${itemName.trim()}」を${conversion.kcal} kcal（${conversion.itemKcal} kcal × ${conversion.quantity}）の一時項目として保存します。変換後は品目のkcalを変更しても、この記録には反映されません。`
                    : ""}
                confirmLabel="変換"
                variant="danger"
                onConfirm={confirmConversion}
                onCancel={cancelConversion}
            />
            {#if regularConversion}
                <Dialog title="通常項目への変換" onClose={cancelConversion}>
                    <form class="p-6" onsubmit={confirmRegularConversion}>
                        <p class="mb-4 text-gray-700 dark:text-gray-200">
                            「{regularConversion.item
                                .name}」は1個当たり{regularConversion.item.kcal}
                            kcal。変換後は品目のkcalの変更が、この記録にも反映されます。
                        </p>
                        <label
                            for="calorie-conversion-quantity"
                            class="text-base text-gray-700 dark:text-gray-200"
                        >
                            数量
                        </label>
                        <input
                            id="calorie-conversion-quantity"
                            type="number"
                            min="0"
                            step="1"
                            required
                            bind:value={regularConversion.quantity}
                            class={inputClass}
                        />
                        <p class="mt-4 text-gray-700 dark:text-gray-200">
                            {regularConversion.previousKcal} kcal → {regularConversion
                                .item.kcal * (regularConversion.quantity ?? 0)} kcal
                        </p>
                        <div class="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                onclick={cancelConversion}
                                class={grayButtonClass}
                            >
                                キャンセル
                            </button>
                            <button
                                type="submit"
                                class="cursor-pointer rounded bg-blue-600 px-6 py-2 text-white hover:bg-blue-700"
                            >
                                変換
                            </button>
                        </div>
                    </form>
                </Dialog>
            {/if}
        </Dialog>
    {/if}

    <CalorieFilterStatus keywords={filterKeywords} onClear={onClearFilter} />
    <table class="w-full table-fixed text-left text-base">
        <colgroup>
            <col class="w-14 sm:w-36" /><col /><col class="w-12 sm:w-16" /><col
                class="w-14 sm:w-16"
            /><col class="w-10" />
        </colgroup>
        <thead
            class="border-b border-gray-200 text-gray-600 dark:border-gray-700 dark:text-gray-300"
        >
            <tr>
                <th class="p-2 whitespace-nowrap">日時</th><th
                    class="p-2 whitespace-nowrap"
                >
                    品目
                </th><th class="p-2 text-right whitespace-nowrap">数量</th><th
                    class="p-2 text-right whitespace-nowrap"
                >
                    kcal
                </th><th class="p-2"></th>
            </tr>
        </thead>
        <tbody>
            {#each visibleRecords as record (record.id)}
                <tr
                    class="border-b border-gray-200 text-gray-800 last:border-0 dark:border-gray-700 dark:text-gray-100"
                    data-testid="calorie-record-row"
                >
                    <td class="p-2 whitespace-nowrap">
                        <span class="grid sm:hidden">
                            <span>
                                {formatLocalMonthDay(
                                    new Date(record.consumedAt),
                                )}
                            </span><span>
                                {formatLocalTime(new Date(record.consumedAt))}
                            </span>
                        </span>
                        <span class="hidden sm:inline">
                            {formatLocalMinute(new Date(record.consumedAt))}
                        </span>
                    </td>
                    <td class="p-2" title={record.itemName}>
                        <span class="flex items-center gap-1">
                            <span class="truncate">{record.itemName}</span>
                            {#if unsentIds?.has(record.id)}
                                <UnsentIcon />
                            {/if}
                        </span>
                    </td>
                    <td
                        class="p-2 text-right"
                        aria-label={record.temporary
                            ? "一時項目のため数量欄は空欄"
                            : undefined}
                    >
                        {record.temporary ? "" : record.quantity}
                    </td>
                    <td class="p-2 text-right">{record.totalKcal}</td>
                    <td class="p-2 text-right">
                        <div
                            class="relative"
                            data-record-menu
                            use:menuBehavior={{
                                open: openMenuId === record.id,
                                onClose: () => (openMenuId = undefined),
                            }}
                        >
                            <button
                                type="button"
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === record.id
                                            ? undefined
                                            : record.id)}
                                class="cursor-pointer rounded px-1 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
                                data-testid="calorie-record-menu-btn"
                                aria-label="記録の操作"
                                title="操作"
                            >
                                ⋯
                            </button>
                            {#if openMenuId === record.id}
                                <div
                                    class={menuFrameClass}
                                    data-menu-frame
                                    role="menu"
                                    data-testid="calorie-record-menu"
                                >
                                    <button
                                        type="button"
                                        onclick={() => copy(record)}
                                        class={menuBlueItemClass}
                                        data-testid="calorie-record-copy"
                                        role="menuitem"
                                    >
                                        コピー
                                    </button>
                                    <button
                                        type="button"
                                        onclick={() => edit(record)}
                                        class={menuBlueItemClass}
                                        role="menuitem"
                                    >
                                        編集
                                    </button>
                                    <button
                                        type="button"
                                        onclick={() => remove(record)}
                                        disabled={record.id <= 0}
                                        title={record.id <= 0
                                            ? "送信が終わると削除できます"
                                            : undefined}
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
                        class="p-4 text-center text-gray-600 dark:text-gray-400"
                    >
                        {records.length === 0
                            ? "この期間の記録はありません"
                            : "該当する記録はありません"}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</section>
