<script lang="ts">
    import Icon from "#lib/components/ui/Icon.svelte";
    import { onDestroy, tick } from "svelte";
    import {
        cardClass,
        emptyTextClass,
        inputClass,
        labelTextClass,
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
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import CalorieFilterStatus from "./CalorieFilterStatus.svelte";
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
    }

    let {
        items,
        onCreate,
        onUpdate,
        onDelete,
        addName = $bindable(""),
        filterKeywords,
        onClearFilter,
    }: Props = $props();
    type FormValue = { name: string; kcal: string; note: string };
    let editing = $state<FormValue & { session: symbol; item: Item }>();
    let addSession = Symbol();
    let add = $state({ kcal: "", note: "" });
    const fields = $derived(editing ?? add);
    const name = $derived(editing?.name ?? addName);
    let addForm = $state<HTMLFormElement>();
    let editForm = $state<HTMLFormElement>();
    let openMenuId = $state<number | undefined>();
    let pending = $state(0);
    let deleting = $state<symbol | undefined>();
    type Submitted = {
        item: Item | undefined;
        value: FormValue;
        requestId: string | undefined;
        // pyfltr: allow-comment — 編集の書きかけは、保存に成功した時に消す。
        draft: DraftSubmission | undefined;
    };
    let unsaved = $state<UnsavedEntry<Submitted>[]>([]);
    const failedAdds = createFailedAdds<Submitted>(draftKeys.failedItems);
    let destroyed = false;
    onDestroy(() => (destroyed = true));
    const updates = createKeyedQueue();
    const markLatest = createLatestTracker();

    let deleteTarget = $state<Item | undefined>();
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
            await tick();
            if (!deleteTarget && document.activeElement === document.body) {
                addForm
                    ?.querySelector<HTMLButtonElement>('button[type="submit"]')
                    ?.focus();
            }
        } finally {
            if (deleting === request) deleting = undefined;
        }
    }

    const addDraft = createDraft<FormValue>({
        key: () => draftKeys.itemAdd,
        read: () => ({
            name: addName,
            kcal: numberText(add.kcal),
            note: add.note,
        }),
        apply: ({ name, kcal, note }) => {
            addSession = Symbol();
            addName = name;
            add = { kcal, note };
        },
    });
    addDraft.open({ name: "", kcal: "", note: "" }, "add");

    const editDraft = createDraft<FormValue>({
        key: () => editing && draftKeys.itemEdit(editing.item.id),
        read: () => ({
            name: editing?.name ?? "",
            kcal: numberText(editing?.kcal),
            note: editing?.note ?? "",
        }),
        apply: (value) => {
            if (editing) Object.assign(editing, value);
        },
    });

    function describeForm({ name, kcal, note }: FormValue): string {
        return [name, `${kcal} kcal`, `備考: ${note || "なし"}`].join("\n");
    }

    function closeEdit() {
        editDraft.close();
        editing = undefined;
    }

    function setName(value: string) {
        if (editing) editing.name = value;
        else addName = value;
    }

    function edit(item: Item) {
        openMenuId = undefined;
        const value = {
            name: item.name,
            kcal: String(item.kcal),
            note: item.note,
        };
        editing = { ...value, session: Symbol(), item };
        editDraft.open(value, "edit");
    }

    function formVersion(): FormVersion {
        return {
            session: editing?.session ?? addSession,
            snapshot: JSON.stringify([editing, addDraft.submission().value]),
        };
    }

    function restore(submitted: Submitted) {
        const { item, value } = submitted;
        if (item) {
            edit(item);
            if (submitted.draft?.untouched) return;
            editDraft.restore();
            if (editing && !editDraft.conflict) Object.assign(editing, value);
        } else {
            addSession = Symbol();
            addName = value.name;
            add = { kcal: value.kcal, note: value.note };
        }
        restored = { version: formVersion(), submitted };
    }

    let restored = $state.raw<{ version: FormVersion; submitted: Submitted }>();

    let dispatching = false;

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (
            dispatching ||
            !name.trim() ||
            !Number.isInteger(Number(fields.kcal)) ||
            Number(fields.kcal) <= 0
        )
            return;
        const before = formVersion();
        const resent =
            restored && sameForm(restored.version, before)
                ? restored.submitted
                : undefined;
        restored = undefined;
        const submitted: Submitted = resent ?? {
            item: editing?.item,
            value: { name, kcal: fields.kcal, note: fields.note },
            requestId: editing ? undefined : crypto.randomUUID(),
            draft: editing && editDraft.submission(),
        };
        dispatching = true;
        await send(submitted, () => {
            dispatching = false;
            if (!sameForm(before, formVersion())) return undefined;
            if (editing) closeEdit();
            else addDraft.discard();
            return formVersion();
        });
    }

    async function send(
        submitted: Submitted,
        clear?: () => FormVersion | undefined,
    ) {
        const input = {
            name: submitted.value.name,
            kcal: Number(submitted.value.kcal),
            note: submitted.value.note,
        };
        const itemId = submitted.item?.id;
        const requestId = submitted.requestId;
        let isLatest = () => true;
        if (itemId !== undefined) {
            isLatest = markLatest(itemId);
            unsaved = unsaved.filter(
                (entry) => entry.value.item?.id !== itemId,
            );
        }
        pending++;
        const saved = startRequest(() =>
            itemId === undefined
                ? onCreate({ ...input, requestId })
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
        const succeeded = await saved;
        if (succeeded && submitted.draft) settleDraft(submitted.draft);
        if (!succeeded && isLatest()) {
            if (!destroyed && cleared && sameForm(cleared, formVersion()))
                restore(submitted);
            else if (!submitted.item && submitted.requestId)
                failedAdds.add(
                    submitted.requestId,
                    submitted.value.name,
                    submitted,
                );
            else unsaved = addUnsaved(unsaved, submitted.value.name, submitted);
        }
        pending--;
    }

    function forget(entry: UnsavedEntry<Submitted>) {
        unsaved = removeUnsaved(unsaved, entry.key);
        failedAdds.remove(entry.key);
    }

    function retry(entry: UnsavedEntry<Submitted>) {
        forget(entry);
        void send(entry.value);
    }

    function restoreUnsaved(entry: UnsavedEntry<Submitted>) {
        forget(entry);
        restore(entry.value);
    }

    function dismiss(entry: UnsavedEntry<Submitted>) {
        forget(entry);
        if (entry.value.draft) dropDraft(entry.value.draft);
    }

    const formBlank = $derived(!editing && !addDraft.dirty);
</script>

<section class={cardClass} aria-labelledby="calorie-items-title">
    <div class="mb-3 flex items-center gap-2">
        <h2 id="calorie-items-title" class={sectionTitleClass}>品目</h2>
        <BusyIndicator busy={pending > 0} label="品目を保存中" />
    </div>
    <CalorieUnsavedList
        entries={[...failedAdds.entries, ...unsaved]}
        canRestore={formBlank}
        onRetry={retry}
        onRestore={restoreUnsaved}
        onDismiss={dismiss}
    />
    {#snippet nameInput()}
        <input
            id="calorie-item-name"
            bind:value={() => name, setName}
            required
            maxlength="255"
            pattern=".*\S.*"
            title="空白以外の文字を入力してください"
            placeholder={editing ? undefined : "品目名"}
            class={inputClass}
        />
    {/snippet}
    {#snippet kcalInput()}
        <input
            id="calorie-item-kcal"
            bind:value={fields.kcal}
            required
            type="number"
            min="1"
            step="1"
            placeholder={editing ? undefined : "kcal"}
            class={inputClass}
        />
    {/snippet}
    {#snippet noteInput()}
        <input
            id="calorie-item-note"
            bind:value={fields.note}
            maxlength="10000"
            placeholder={editing ? undefined : "備考"}
            class={inputClass}
        />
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
            class="mb-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_4rem_5rem_auto]"
            onsubmit={submit}
        >
            <label class="sr-only" for="calorie-item-name">品目名</label>
            {@render nameInput()}
            <label class="sr-only" for="calorie-item-kcal">kcal</label>
            {@render kcalInput()}
            <label class="sr-only" for="calorie-item-note">備考</label>
            {@render noteInput()}
            <div class="flex gap-2">
                <Button type="submit" variant="primary" aria-label="品目を追加">
                    追加
                </Button>
            </div>
        </form>
    {:else}
        <Dialog title="品目の編集" onClose={closeEdit}>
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
                        <label for="calorie-item-name" class={labelTextClass}>
                            品目名
                        </label>
                        {@render nameInput()}
                    </div>
                    <div class={sideFieldClass}>
                        <label for="calorie-item-kcal" class={labelTextClass}>
                            kcal
                        </label>
                        {@render kcalInput()}
                    </div>
                    <div class={sideFieldClass}>
                        <label for="calorie-item-note" class={labelTextClass}>
                            備考
                        </label>
                        {@render noteInput()}
                    </div>
                </div>
                <DialogActions>
                    <CancelButton /><Button
                        type="submit"
                        variant="primary"
                        size="lg"
                    >
                        保存
                    </Button>
                </DialogActions>
            </form>
        </Dialog>
    {/if}

    <!-- 横スクロールの要素で囲むと、最後の行の「⋯」メニューが表の下端で切り取られるため囲まない -->
    <CalorieFilterStatus
        keywords={filterKeywords}
        onClear={onClearFilter}
        focus={() => addForm?.querySelector<HTMLElement>("#calorie-item-name")}
    />
    <table class={tableClass}>
        <colgroup>
            <col /><col class="w-16" /><col class="w-20" /><col class="w-10" />
        </colgroup>
        <thead class={tableHeadClass}>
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
                <tr class={tableRowClass} data-testid="calorie-item-row">
                    <td class="p-2 wrap-anywhere sm:truncate" title={item.name}>
                        {item.name}
                    </td>
                    <td class="p-2 text-right">{item.kcal}</td>
                    <td
                        class="text-sub p-2 wrap-anywhere sm:truncate"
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
                            <IconButton
                                onclick={() =>
                                    (openMenuId =
                                        openMenuId === item.id
                                            ? undefined
                                            : item.id)}
                                class="-my-1"
                                data-testid="calorie-item-menu-btn"
                                aria-label="「{item.name}」の品目の操作"
                                title="操作"
                            >
                                <Icon name="menu" />
                            </IconButton>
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
                                        class={menuItemClass}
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
                                                class="block text-sm"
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
                    <td colspan="4" class={emptyTextClass}>
                        {items.length === 0
                            ? "品目はありません"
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
