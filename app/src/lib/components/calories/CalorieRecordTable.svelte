<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import {
        cardClass,
        emptyTextClass,
        fieldLabelClass,
        inputClass,
        labelTextClass,
        leadTextClass,
        menuItemClass,
        menuDangerItemClass,
        menuFrameClass,
        sectionTitleClass,
        sideFieldClass,
        sideFieldsClass,
        tableClass,
        tableHeadClass,
        tableRowClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import { MAX_CALORIE_WINDOW_OFFSET } from "#lib/schemas.ts";
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import {
        formatLocalMinute,
        pad2,
        utcOffsetMinutesAt,
    } from "#lib/date-time.ts";
    import { onDestroy, onMount } from "svelte";

    import {
        createDraft,
        dropDraft,
        settleDraft,
        type DraftSubmission,
    } from "#lib/client/ui/drafts.svelte.ts";
    import { numberText } from "./number-text.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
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
    import { createFailedAdds } from "./failed-adds.svelte.ts";
    import { createKeyedQueue } from "./keyed-queue.ts";
    import {
        clearAfterSend,
        sameForm,
        startRequest,
        type FormVersion,
    } from "./send-first.ts";
    import UnsentIcon from "#lib/components/ui/UnsentIcon.svelte";
    import CalorieFilterStatus from "./CalorieFilterStatus.svelte";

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
            previous: {
                record: RecordRow;
                openedAt: number;
                draft?: DraftSubmission;
            },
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
    type Conversion =
        | {
              kind: "temporary";
              itemKcal: number;
              quantity: number;
              kcal: number;
          }
        | {
              kind: "regular";
              item: Item;
              previousKcal: number;
              quantity: number;
          };
    type Fields = {
        consumedAt: string;
        quantity: string;
        keepTemporary: boolean;
    };
    type EditState = Fields & {
        session: symbol;
        record: RecordRow;
        openedAt: number;
        itemName: string;
        conversion?: Conversion;
    };
    const DEFAULT_QUANTITY = "1";
    let addSession = Symbol();
    let add = $state<Fields>({
        consumedAt: formatLocalMinute(new Date()),
        quantity: DEFAULT_QUANTITY,
        keepTemporary: false,
    });
    let consumedAtEdited = $state(false);
    let editing = $state<EditState>();
    const fields = $derived(editing ?? add);
    const conversion = $derived(
        editing?.conversion?.kind === "temporary"
            ? editing.conversion
            : undefined,
    );
    const regularConversion = $derived(
        editing?.conversion?.kind === "regular"
            ? editing.conversion
            : undefined,
    );
    let pending = $state(0);
    let openMenuId = $state<number | undefined>();
    const itemName = $derived(editing?.itemName ?? addItemName);
    let addForm = $state<HTMLFormElement | undefined>();
    let editForm = $state<HTMLFormElement | undefined>();
    const visibleRecords = $derived(
        records.filter((record) => {
            const name = record.itemName.toLowerCase();
            return filterKeywords.every((keyword) =>
                name.includes(keyword.toLowerCase()),
            );
        }),
    );
    // pyfltr: allow-comment — CSVで取り込んだ品目名は前後の空白を持てるため、入力のままの一致を先に探す。
    function findItem(name: string) {
        return (
            items.find((item) => item.name === name) ??
            items.find((item) => item.name === name.trim())
        );
    }
    const matchedItem = $derived(findItem(itemName));
    const temporary = $derived(
        itemName.trim() !== "" &&
            (fields.keepTemporary || matchedItem === undefined),
    );
    const convertible = $derived(
        !fields.keepTemporary && matchedItem !== undefined,
    );
    const quantityLabel = $derived(temporary ? "kcal" : "数量");

    onMount(() =>
        startMinuteTicker(() => {
            if (!consumedAtEdited)
                add.consumedAt = formatLocalMinute(new Date());
        }),
    );

    function formatLocalMonthDay(date: Date): string {
        return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
    }

    function formatLocalTime(date: Date): string {
        return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    }

    type FormValue = Fields & { itemName: string };

    // pyfltr: allow-comment — 直していない日時は今の時刻に合わせて変わるため、空として残す。
    const addDraft = createDraft<FormValue>({
        key: () => draftKeys.recordAdd,
        read: () => ({
            itemName: addItemName,
            quantity: numberText(add.quantity),
            keepTemporary: add.keepTemporary,
            consumedAt: consumedAtEdited ? add.consumedAt : "",
        }),
        apply: (value) => {
            addSession = Symbol();
            addItemName = value.itemName;
            consumedAtEdited = value.consumedAt !== "";
            add = {
                consumedAt: value.consumedAt || formatLocalMinute(new Date()),
                quantity: value.quantity,
                keepTemporary: value.keepTemporary,
            };
        },
    });
    addDraft.open(
        {
            itemName: "",
            quantity: DEFAULT_QUANTITY,
            keepTemporary: false,
            consumedAt: "",
        },
        "add",
    );

    const editDraft = createDraft<FormValue>({
        key: () => editing && draftKeys.recordEdit(editing.record.id),
        read: () => ({
            itemName: editing?.itemName ?? "",
            quantity: numberText(editing?.quantity),
            keepTemporary: editing?.keepTemporary ?? false,
            consumedAt: editing?.consumedAt ?? "",
        }),
        apply: (value) => {
            if (editing) Object.assign(editing, value);
        },
    });

    function describeForm(value: FormValue): string {
        const isItem =
            !value.keepTemporary && findItem(value.itemName) !== undefined;
        return [
            value.consumedAt,
            value.itemName,
            isItem ? `数量: ${value.quantity}` : `${value.quantity} kcal`,
        ].join("\n");
    }

    function closeEdit() {
        editDraft.close();
        editing = undefined;
    }

    function setItemName(value: string) {
        if (editing) editing.itemName = value;
        else addItemName = value;
    }

    function edit(record: RecordRow, openedAt = Date.now()) {
        openMenuId = undefined;
        const value = {
            itemName: record.itemName,
            quantity: String(record.quantity),
            keepTemporary: record.temporary,
            consumedAt: formatLocalMinute(new Date(record.consumedAt)),
        };
        editing = { ...value, session: Symbol(), record, openedAt };
        editDraft.open(value, "edit");
    }

    function copy(record: RecordRow) {
        openMenuId = undefined;
        addSession = Symbol();
        add = {
            consumedAt: formatLocalMinute(new Date()),
            quantity: String(record.quantity),
            keepTemporary: record.temporary,
        };
        consumedAtEdited = false;
        addItemName = record.itemName;
    }

    function remove(record: RecordRow) {
        openMenuId = undefined;
        onDelete(record);
    }

    function consumedAtOffset(): number {
        return utcOffsetMinutesAt(
            fields.consumedAt,
            editing ? new Date(editing.record.consumedAt) : new Date(),
        );
    }

    function parseQuantity(): number | undefined {
        const value = Number(fields.quantity);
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
            consumedAt: fields.consumedAt,
            ...target,
            quantity: numericQuantity,
            tzOffsetMinutes: consumedAtOffset(),
        };
        await saveRecord(input);
    }

    function formVersion(): FormVersion {
        return {
            session: editing?.session ?? addSession,
            snapshot: JSON.stringify([editing, addDraft.submission().value]),
        };
    }

    function restore(job: Job) {
        const { value, record, openedAt } = job;
        if (record) {
            edit(record, openedAt);
            if (job.draft?.untouched) return;
            editDraft.restore();
            if (editing && !editDraft.conflict) Object.assign(editing, value);
        } else {
            addSession = Symbol();
            add = {
                consumedAt: value.consumedAt,
                quantity: value.quantity,
                keepTemporary: value.keepTemporary,
            };
            consumedAtEdited = job.consumedAtEdited;
            addItemName = value.itemName;
        }
        restored = { version: formVersion(), job };
    }

    let restored = $state.raw<{ version: FormVersion; job: Job }>();

    let dispatching = false;

    async function saveRecord(input: RecordInput) {
        if (dispatching) return;
        const before = formVersion();
        const resent =
            restored && sameForm(restored.version, before)
                ? restored.job
                : undefined;
        restored = undefined;
        const job: Job = resent ?? {
            record: editing?.record,
            openedAt: editing?.openedAt ?? Date.now(),
            value: {
                itemName,
                quantity: fields.quantity,
                keepTemporary: fields.keepTemporary,
                consumedAt: fields.consumedAt,
            },
            consumedAtEdited,
            draft: editing && editDraft.submission(),
            input: editing
                ? input
                : { ...input, requestId: crypto.randomUUID() },
        };
        dispatching = true;
        await send(job, () => {
            dispatching = false;
            if (!sameForm(before, formVersion())) return undefined;
            if (editing) closeEdit();
            else addDraft.discard();
            return formVersion();
        });
    }

    type Job = {
        record: RecordRow | undefined;
        openedAt: number;
        value: FormValue;
        consumedAtEdited: boolean;
        // pyfltr: allow-comment — 編集の書きかけは、保存に成功した時に消す。
        draft: DraftSubmission | undefined;
        input: RecordInput;
    };
    let unsaved = $state<UnsavedEntry<Job>[]>([]);
    const failedAdds = createFailedAdds<Job>(draftKeys.failedRecords);
    let destroyed = false;
    onDestroy(() => (destroyed = true));
    const updates = createKeyedQueue();
    const markLatest = createLatestTracker();

    async function send(job: Job, clear?: () => FormVersion | undefined) {
        const { record } = job;
        const recordId = record?.id;
        let isLatest = () => true;
        if (recordId !== undefined) {
            isLatest = markLatest(recordId);
            unsaved = unsaved.filter(
                (entry) => entry.value.record?.id !== recordId,
            );
        }
        pending++;
        const saved = startRequest(() =>
            record === undefined
                ? onCreate(job.input)
                : updates(record.id, () =>
                      onUpdate(
                          { recordId: record.id, ...job.input },
                          {
                              record,
                              openedAt: job.openedAt,
                              draft: job.draft,
                          },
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
        const succeeded = await saved;
        if (succeeded && job.draft) settleDraft(job.draft);
        if (!succeeded && isLatest()) {
            if (!destroyed && cleared && sameForm(cleared, formVersion()))
                restore(job);
            else if (!record && job.input.requestId)
                failedAdds.add(
                    job.input.requestId,
                    job.value.itemName.trim(),
                    job,
                );
            else unsaved = addUnsaved(unsaved, job.value.itemName.trim(), job);
        }
        pending--;
    }

    function forget(entry: UnsavedEntry<Job>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        failedAdds.remove(entry.key);
    }

    function retry(entry: UnsavedEntry<Job>) {
        forget(entry);
        void send(entry.value);
    }

    function restoreUnsaved(entry: UnsavedEntry<Job>) {
        forget(entry);
        restore(entry.value);
    }

    function dismiss(entry: UnsavedEntry<Job>) {
        forget(entry);
        if (entry.value.draft) dropDraft(entry.value.draft);
    }

    const formBlank = $derived(!editing && !addDraft.dirty);

    function cancelConversion() {
        if (editing) editing.conversion = undefined;
    }

    function requestConversion() {
        const numericQuantity = parseQuantity();
        if (
            !editForm?.reportValidity() ||
            !matchedItem ||
            numericQuantity === undefined
        )
            return;
        if (!editing) return;
        editing.conversion = {
            kind: "temporary",
            itemKcal: matchedItem.kcal,
            quantity: numericQuantity,
            kcal: matchedItem.kcal * numericQuantity,
        };
    }

    async function confirmConversion() {
        if (!conversion) return;
        await saveRecord({
            consumedAt: fields.consumedAt,
            temporaryName: itemName.trim(),
            quantity: conversion.kcal,
            tzOffsetMinutes: consumedAtOffset(),
        });
    }

    function requestRegularConversion() {
        const kcal = parseQuantity();
        if (!editForm?.reportValidity() || !matchedItem || kcal === undefined)
            return;
        if (!editing) return;
        editing.conversion = {
            kind: "regular",
            item: matchedItem,
            previousKcal: kcal,
            quantity: 1,
        };
    }

    async function confirmRegularConversion(event: SubmitEvent) {
        event.preventDefault();
        if (!regularConversion) return;
        await saveRecord({
            consumedAt: fields.consumedAt,
            itemId: regularConversion.item.id,
            quantity: regularConversion.quantity,
            tzOffsetMinutes: consumedAtOffset(),
        });
    }
</script>

<section class={cardClass} aria-labelledby="calorie-records-title">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
            <h2 id="calorie-records-title" class={sectionTitleClass}>記録</h2>
            <BusyIndicator
                busy={pending > 0 || loadingPeriod}
                label={pending > 0 ? "記録を保存中" : "記録を取得中"}
            />
        </div>
        <div class="flex flex-wrap items-center gap-2">
            <span
                class="text-sub text-sm whitespace-nowrap"
                data-testid="calorie-record-period"
            >
                {period.startDate}〜{period.endDate}
            </span>
            <div class="flex gap-2">
                <Button
                    disabled={windowOffset === MAX_CALORIE_WINDOW_OFFSET}
                    onclick={() => onWindowChange(windowOffset + 1)}
                    variant="secondary"
                >
                    前の30日
                </Button>
                <Button
                    disabled={windowOffset === 0}
                    onclick={() => onWindowChange(windowOffset - 1)}
                    variant="secondary"
                >
                    次の30日
                </Button>
            </div>
        </div>
    </div>
    <CalorieUnsavedList
        entries={[...failedAdds.entries, ...unsaved]}
        canRestore={formBlank}
        onRetry={retry}
        onRestore={restoreUnsaved}
        onDismiss={dismiss}
    />

    {#snippet datetimeInput()}
        <input
            id="calorie-record-datetime"
            bind:value={
                () => fields.consumedAt,
                (value) => {
                    fields.consumedAt = value;
                    if (!editing) consumedAtEdited = true;
                }
            }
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
            list="calorie-item-options"
            required
            maxlength="255"
            placeholder={editing ? undefined : "品目"}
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
            bind:value={fields.quantity}
            required
            type="number"
            min="0"
            step="1"
            placeholder={editing ? undefined : quantityLabel}
            class={inputClass}
        />
    {/snippet}
    {#snippet temporaryNotice(inDialog: boolean)}
        <p class={leadTextClass} data-testid="calorie-record-temporary-notice">
            {inDialog
                ? "一時項目として記録します（品目表には登録しません）。"
                : "一時項目として記録します。数量の欄にはkcalを入力してください。"}
        </p>
    {/snippet}

    {#if !editing}
        <DraftRestore
            draft={addDraft}
            focus={() => addForm?.querySelector("input")}
            class="mb-3"
        />
        <form
            bind:this={addForm}
            data-draft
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
            <div class="flex gap-2">
                <Button type="submit" variant="primary" aria-label="記録を追加">
                    追加
                </Button>
                <Button onclick={addDraft.discard} variant="secondary">
                    取消
                </Button>
            </div>
            {#if temporary}
                <div class="sm:col-span-4">
                    {@render temporaryNotice(false)}
                </div>
            {/if}
        </form>
    {:else}
        <Dialog title="記録の編集" onClose={closeEdit}>
            <DraftChoice
                draft={editDraft}
                describe={describeForm}
                focus={() => editForm?.querySelector("input")}
            />
            <form
                bind:this={editForm}
                data-draft
                class="@container"
                hidden={editDraft.conflict !== undefined}
                onsubmit={submit}
            >
                <DraftRestore
                    draft={editDraft}
                    focus={() => editForm?.querySelector("input")}
                    class="mb-3"
                />
                <div class={sideFieldsClass}>
                    <div class={sideFieldClass}>
                        <label
                            for="calorie-record-datetime"
                            class={labelTextClass}
                        >
                            日時
                        </label>
                        {@render datetimeInput()}
                    </div>
                    <div class={sideFieldClass}>
                        <label for="calorie-record-item" class={labelTextClass}>
                            品目
                        </label>
                        {@render itemInput()}
                    </div>
                    <div class={sideFieldClass}>
                        <label
                            for="calorie-record-quantity"
                            class={labelTextClass}
                        >
                            {quantityLabel}
                        </label>
                        {@render quantityInput()}
                    </div>
                </div>
                {#if temporary}
                    <div class="mt-3">{@render temporaryNotice(true)}</div>
                    {#if fields.keepTemporary && !matchedItem}
                        <p class="text-sub mt-2 text-base">
                            通常項目に変換するには、品目表にある名前を選択してください。
                        </p>
                    {/if}
                {/if}
                <DialogActions>
                    {#snippet aside()}{#if convertible}
                            <Button
                                onclick={requestConversion}
                                variant="danger"
                            >
                                一時項目に変換
                            </Button>
                        {:else if fields.keepTemporary && matchedItem}
                            <Button
                                onclick={requestRegularConversion}
                                variant="secondary"
                            >
                                通常項目に変換
                            </Button>
                        {/if}{/snippet}<CancelButton /><Button
                        type="submit"
                        variant="primary"
                        size="lg"
                    >
                        保存
                    </Button>
                </DialogActions>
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
                    <form onsubmit={confirmRegularConversion}>
                        <p class="text-body mb-4">
                            「{regularConversion.item
                                .name}」は1個当たり{regularConversion.item.kcal}
                            kcal。変換後は品目のkcalの変更が、この記録にも反映されます。
                        </p>
                        <label
                            for="calorie-conversion-quantity"
                            class={fieldLabelClass}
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
                        <p class="text-body mt-4">
                            {regularConversion.previousKcal} kcal → {regularConversion
                                .item.kcal * (regularConversion.quantity ?? 0)} kcal
                        </p>
                        <DialogActions>
                            <CancelButton />
                            <Button type="submit" variant="primary" size="lg">
                                変換
                            </Button>
                        </DialogActions>
                    </form>
                </Dialog>
            {/if}
        </Dialog>
    {/if}

    <CalorieFilterStatus
        keywords={filterKeywords}
        onClear={onClearFilter}
        focus={() =>
            addForm?.querySelector<HTMLElement>("#calorie-record-item")}
    />
    <table class={tableClass}>
        <colgroup>
            <col class="w-14 sm:w-36" /><col /><col class="w-12 sm:w-16" /><col
                class="w-14 sm:w-16"
            /><col class="w-10" />
        </colgroup>
        <thead class={tableHeadClass}>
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
                <tr class={tableRowClass} data-testid="calorie-record-row">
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
                            <span class="min-w-0 wrap-anywhere sm:truncate">
                                {record.itemName}
                            </span>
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
                            <IconButton
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === record.id
                                            ? undefined
                                            : record.id)}
                                class="-my-1"
                                data-testid="calorie-record-menu-btn"
                                aria-label="{formatLocalMinute(
                                    new Date(record.consumedAt),
                                )}「{record.itemName}」の記録の操作"
                                title="操作"
                            >
                                <Icon name="menu" />
                            </IconButton>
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
                                        class={menuItemClass}
                                        data-testid="calorie-record-copy"
                                        role="menuitem"
                                    >
                                        コピー
                                    </button>
                                    <button
                                        type="button"
                                        onclick={() => edit(record)}
                                        class={menuItemClass}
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
                    <td colspan="5" class={emptyTextClass}>
                        {records.length === 0
                            ? "この期間の記録はありません"
                            : "該当する記録はありません"}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</section>
