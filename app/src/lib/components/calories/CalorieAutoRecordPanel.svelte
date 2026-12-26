<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { tick } from "svelte";
    import {
        cardClass,
        choiceInputClass,
        emptyTextClass,
        errorTextClass,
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
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { menuBehavior } from "#lib/actions/menu.ts";
    import { getDeviceTimeZone } from "#lib/date-time.ts";

    import { createDraft } from "#lib/client/ui/drafts.svelte.ts";
    import { numberText } from "./number-text.ts";
    import { draftKeys } from "#lib/client/ui/draft-keys.ts";
    import DraftChoice from "#lib/components/ui/DraftChoice.svelte";
    import DraftRestore from "#lib/components/ui/DraftRestore.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import CalorieUnsavedList from "./CalorieUnsavedList.svelte";
    import { createPanelSender, type PanelJob } from "./panel-sender.svelte.ts";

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
    }

    let { items, autoRecords, onCreate, onUpdate, onDelete }: Props = $props();
    type FormValue = { timeOfDay: string; itemName: string; quantity: string };
    const DEFAULT_QUANTITY = "1";
    const BLANK = { timeOfDay: "", itemName: "", quantity: DEFAULT_QUANTITY };
    let add = $state<FormValue>({ ...BLANK });
    let editing = $state<
        FormValue & { session: symbol; autoRecord: AutoRecord }
    >();
    const fields = $derived(editing ?? add);
    let formEl = $state<HTMLFormElement>();
    let deleteTarget = $state<AutoRecord | undefined>();
    let openMenuId = $state<number | undefined>();
    let deleting = $state<symbol | undefined>();

    const addDraft = createDraft<FormValue>({
        key: () => draftKeys.autoRecordAdd,
        read: () => ({ ...add, quantity: numberText(add.quantity) }),
        apply: (value) => {
            sender.renewAdd();
            add = { ...value };
            itemError = "";
        },
    });

    const editDraft = createDraft<FormValue>({
        key: () => editing && draftKeys.autoRecordEdit(editing.autoRecord.id),
        read: () => ({
            timeOfDay: editing?.timeOfDay ?? "",
            itemName: editing?.itemName ?? "",
            quantity: numberText(editing?.quantity),
        }),
        apply: (value) => {
            if (editing) Object.assign(editing, value);
            itemError = "";
        },
    });

    function describeForm(value: FormValue): string {
        return [
            value.timeOfDay,
            value.itemName,
            `数量: ${value.quantity}`,
        ].join("\n");
    }

    function closeEdit() {
        editDraft.close();
        editing = undefined;
        itemError = "";
    }

    function edit(autoRecord: AutoRecord) {
        openMenuId = undefined;
        const value = {
            timeOfDay: autoRecord.timeOfDay,
            itemName: autoRecord.itemName,
            quantity: String(autoRecord.quantity),
        };
        editing = { ...value, session: Symbol(), autoRecord };
        editDraft.open(value, "edit");
    }

    async function toggle(autoRecord: AutoRecord) {
        await sender.update(autoRecord.id, () =>
            onUpdate({
                autoRecordId: autoRecord.id,
                timeOfDay: autoRecord.timeOfDay,
                itemId: autoRecord.itemId,
                quantity: autoRecord.quantity,
                enabled: !autoRecord.enabled,
                ...getDeviceTimeZone(),
            }),
        );
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        const item = items.find(
            (candidate) => candidate.name === fields.itemName,
        );
        const numericQuantity = Number(fields.quantity);
        itemError = item ? "" : "品目表にある品目を選んでください。";
        if (!item) itemInputEl?.focus();
        if (!item || !Number.isInteger(numericQuantity) || numericQuantity < 0)
            return;
        const input = {
            timeOfDay: fields.timeOfDay,
            itemId: item.id,
            quantity: numericQuantity,
            enabled: editing?.autoRecord.enabled ?? true,
            ...getDeviceTimeZone(),
        };
        const { timeOfDay, itemName, quantity } = fields;
        await sender.submit(() => ({
            target: editing?.autoRecord,
            value: { timeOfDay, itemName, quantity },
            draft: editing && editDraft.submission(),
            input: editing
                ? input
                : { ...input, requestId: crypto.randomUUID() },
        }));
    }

    type Job = PanelJob<AutoRecord, FormValue> & { input: AutoRecordInput };
    const sender = createPanelSender<AutoRecord, FormValue, Job>({
        failedKey: draftKeys.failedAutoRecords,
        createPath: "calories.createAutoRecord",
        updatePath: "calories.updateAutoRecord",
        create: ({ input }) => onCreate(input),
        update: ({ id }, { input }) => onUpdate({ autoRecordId: id, ...input }),
        requestId: ({ input }) => input.requestId ?? undefined,
        label: ({ value }) => `${value.timeOfDay} ${value.itemName}`,
        addDraft,
        editDraft,
        editing: () => editing,
        openEdit: edit,
        closeEdit,
        fillAdd: ({ value }) => {
            add = { ...value };
            itemError = "";
        },
    });
    let itemError = $state("");
    let itemInputEl = $state<HTMLInputElement>();
    addDraft.open(BLANK, "add");

    async function confirmDelete() {
        if (!deleteTarget || deleting) return;
        const target = deleteTarget;
        const request = Symbol();
        deleting = request;
        try {
            await onDelete(target.id);
            if (deleteTarget === target) deleteTarget = undefined;
            await tick();
            if (!deleteTarget && document.activeElement === document.body) {
                formEl
                    ?.querySelector<HTMLButtonElement>('button[type="submit"]')
                    ?.focus();
            }
        } finally {
            if (deleting === request) deleting = undefined;
        }
    }
</script>

<section class={cardClass} aria-labelledby="calorie-auto-records-title">
    <div class="mb-3 flex items-center gap-2">
        <h2 id="calorie-auto-records-title" class={sectionTitleClass}>
            自動記録
        </h2>
        <BusyIndicator busy={sender.pending} label="自動記録を保存中" />
    </div>
    <CalorieUnsavedList
        entries={sender.entries}
        canRestore={sender.canRestore}
        onRetry={sender.retry}
        onRestore={sender.restore}
        onDismiss={sender.dismiss}
    />
    <p class="mb-3 {leadTextClass}">
        ONの設定は、毎日指定した時刻に記録を追加します。
    </p>

    {#snippet autoRecordForm()}
        <DraftRestore
            draft={editing ? editDraft : addDraft}
            focus={() => formEl?.querySelector("input")}
            class="mb-3"
        />
        <form
            bind:this={formEl}
            data-draft
            class={editing === undefined
                ? "mb-4 grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)_4rem_auto]"
                : "@container"}
            onsubmit={submit}
        >
            <div class={editing === undefined ? "contents" : sideFieldsClass}>
                <div class={editing === undefined ? "min-w-0" : sideFieldClass}>
                    <label
                        class={editing === undefined
                            ? "sr-only"
                            : labelTextClass}
                        for="calorie-auto-time"
                    >
                        時刻
                    </label>
                    <input
                        id="calorie-auto-time"
                        bind:value={fields.timeOfDay}
                        type="time"
                        required
                        class="w-full {inputClass}"
                    />
                </div>
                <div class={editing === undefined ? "min-w-0" : sideFieldClass}>
                    <label
                        class={editing === undefined
                            ? "sr-only"
                            : labelTextClass}
                        for="calorie-auto-item"
                    >
                        品目
                    </label>
                    <div class="min-w-0">
                        <input
                            id="calorie-auto-item"
                            bind:this={itemInputEl}
                            oninput={() => (itemError = "")}
                            aria-invalid={itemError ? "true" : undefined}
                            aria-describedby={itemError
                                ? "calorie-auto-item-error"
                                : undefined}
                            bind:value={fields.itemName}
                            list="calorie-auto-item-options"
                            required
                            placeholder={editing === undefined
                                ? "品目"
                                : undefined}
                            autocomplete="off"
                            class="w-full {inputClass}"
                        />
                        {#if itemError}<p
                                id="calorie-auto-item-error"
                                role="alert"
                                class="mt-1 {errorTextClass}"
                            >
                                {itemError}
                            </p>{/if}
                    </div>
                </div>
                <datalist id="calorie-auto-item-options">
                    {#each items as item (item.id)}<option value={item.name}
                        ></option>{/each}
                </datalist>
                <div class={editing === undefined ? "min-w-0" : sideFieldClass}>
                    <label
                        class={editing === undefined
                            ? "sr-only"
                            : labelTextClass}
                        for="calorie-auto-quantity"
                    >
                        数量
                    </label>
                    <input
                        id="calorie-auto-quantity"
                        bind:value={fields.quantity}
                        required
                        type="number"
                        min="0"
                        step="1"
                        placeholder={editing === undefined ? "数量" : undefined}
                        class="w-full {inputClass}"
                    />
                </div>
            </div>
            {#if editing === undefined}<div>
                    <Button
                        type="submit"
                        variant="primary"
                        aria-label="自動記録を追加"
                    >
                        追加
                    </Button>
                </div>{:else}<DialogActions>
                    <CancelButton /><Button
                        type="submit"
                        variant="primary"
                        size="lg"
                    >
                        保存
                    </Button>
                </DialogActions>{/if}
        </form>
    {/snippet}
    {#if editing !== undefined}
        <Dialog title="自動記録の編集" onClose={closeEdit}>
            <DraftChoice
                draft={editDraft}
                describe={describeForm}
                focus={() => formEl?.querySelector("input")}
            />
            {#if !editDraft.conflict}{@render autoRecordForm()}{/if}
        </Dialog>
    {:else}
        {@render autoRecordForm()}
    {/if}

    <table class={tableClass}>
        <colgroup>
            <col class="w-16" /><col /><col class="w-14" /><col
                class="w-14"
            /><col class="w-10" />
        </colgroup>
        <thead class={tableHeadClass}>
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
                <tr class={tableRowClass} data-testid="calorie-auto-record-row">
                    <td class="p-2">{autoRecord.timeOfDay}</td>
                    <td
                        class="p-2 wrap-anywhere sm:truncate"
                        title={autoRecord.itemName}
                    >
                        {autoRecord.itemName}
                    </td>
                    <td class="p-2 text-right">{autoRecord.quantity}</td>
                    <td class="p-2 text-center">
                        <input
                            class={choiceInputClass}
                            type="checkbox"
                            checked={autoRecord.enabled}
                            onchange={() => toggle(autoRecord)}
                            aria-label={`${autoRecord.timeOfDay} ${autoRecord.itemName}の自動記録`}
                            data-testid="calorie-auto-record-enabled"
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
                            <IconButton
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === autoRecord.id
                                            ? undefined
                                            : autoRecord.id)}
                                class="-my-1"
                                data-testid="calorie-auto-record-menu-btn"
                                aria-label="{autoRecord.timeOfDay}「{autoRecord.itemName}」の自動記録の操作"
                                title="操作"
                            >
                                <Icon name="menu" />
                            </IconButton>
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
                                        class={menuItemClass}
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
                    <td colspan="5" class={emptyTextClass}>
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
