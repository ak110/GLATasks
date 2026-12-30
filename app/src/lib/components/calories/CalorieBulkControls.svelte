<script lang="ts">
    import {
        cardClass,
        errorTextClass,
        inputClass,
        labelTextClass,
        leadTextClass,
        sectionTitleClass,
        subsectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { describeErrorCause } from "#lib/client/ui/extract-error-message.ts";
    import { getDeviceTimeZone } from "#lib/date-time.ts";

    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";

    type Item = Pick<RouterOutputs["calories"]["items"][number], "id" | "name">;
    type BulkCreateInput = RouterInputs["calories"]["bulkCreateRecords"];
    type BulkDeleteInput = RouterInputs["calories"]["bulkDeleteRecords"];
    interface Props {
        items: Item[];
        onBulkCreate: (
            input: BulkCreateInput,
        ) => Promise<
            Pick<RouterOutputs["calories"]["bulkCreateRecords"], "added">
        >;
        onBulkDelete: (
            input: BulkDeleteInput,
        ) => Promise<
            Pick<RouterOutputs["calories"]["bulkDeleteRecords"], "deleted">
        >;
    }

    let { items, onBulkCreate, onBulkDelete }: Props = $props();
    let createStart = $state("");
    let createEnd = $state("");
    let createTime = $state("");
    let createItemName = $state("");
    let createQuantity = $state("1");
    let deleteStart = $state("");
    let deleteEnd = $state("");
    let deleteItemName = $state("");
    let createItemError = $state("");
    let deleteItemError = $state("");
    let createItemEl = $state<HTMLInputElement>();
    let deleteItemEl = $state<HTMLInputElement>();
    const ITEM_ERROR = "品目表にある品目を選んでください。";
    let savedCreate = $state({
        start: "",
        end: "",
        time: "",
        itemName: "",
        quantity: "1",
    });
    let savedDelete = $state({ start: "", end: "", itemName: "" });
    type ResultState =
        { kind: "idle" } | { kind: "success" | "failure"; message: string };
    type DeleteRequest = {
        input: BulkDeleteInput;
        itemName: string;
        fields: { start: string; end: string; itemName: string };
    };
    let createState = $state<
        ResultState | { kind: "sending"; id: symbol; input: BulkCreateInput }
    >({ kind: "idle" });
    let deleteState = $state<
        ResultState | ({ kind: "confirm" | "sending" } & DeleteRequest)
    >({ kind: "idle" });
    const pendingDelete = $derived(
        deleteState.kind === "confirm" || deleteState.kind === "sending"
            ? deleteState
            : undefined,
    );
    function toApiDate(value: string): string {
        return value.replaceAll("-", "/");
    }

    function findItem(name: string): Item | undefined {
        return items.find((candidate) => candidate.name === name);
    }

    async function submitCreate(event: SubmitEvent) {
        event.preventDefault();
        if (createState.kind === "sending") return;
        const item = findItem(createItemName);
        const quantity = Number(createQuantity);
        createItemError = item ? "" : ITEM_ERROR;
        if (!item) createItemEl?.focus();
        if (!item || !Number.isInteger(quantity) || quantity < 0) return;
        const input = {
            startDate: toApiDate(createStart),
            endDate: toApiDate(createEnd),
            timeOfDay: createTime,
            itemId: item.id,
            quantity,
            ...getDeviceTimeZone(),
        };
        const fields = {
            start: createStart,
            end: createEnd,
            time: createTime,
            itemName: createItemName,
            quantity: createQuantity,
        };
        createState = { kind: "sending", id: Symbol(), input };
        try {
            const result = await onBulkCreate(input);
            savedCreate = fields;
            createState = {
                kind: "success",
                message: `${result.added}件の記録を追加しました`,
            };
        } catch (error) {
            createState = {
                kind: "failure",
                message: `${describeErrorCause(error)}。反映されたか記録の一覧を確認してから、再操作してください`,
            };
        } finally {
            if (
                deleteState.kind === "success" ||
                deleteState.kind === "failure"
            ) {
                deleteState = { kind: "idle" };
            }
        }
    }

    function submitDelete(event: SubmitEvent) {
        event.preventDefault();
        if (deleteState.kind === "sending") return;
        const item = findItem(deleteItemName);
        deleteItemError = item ? "" : ITEM_ERROR;
        if (!item) {
            deleteItemEl?.focus();
            return;
        }
        deleteState = {
            kind: "confirm",
            itemName: deleteItemName,
            fields: {
                start: deleteStart,
                end: deleteEnd,
                itemName: deleteItemName,
            },
            input: {
                startDate: toApiDate(deleteStart),
                endDate: toApiDate(deleteEnd),
                itemId: item.id,
                ...getDeviceTimeZone(),
            },
        };
    }

    async function confirmDelete() {
        if (deleteState.kind !== "confirm") return;
        const request = deleteState;
        deleteState = { ...request, kind: "sending" };
        try {
            const result = await onBulkDelete(request.input);
            savedDelete = request.fields;
            deleteState = {
                kind: "success",
                message: `${result.deleted}件の記録を削除しました`,
            };
        } catch (error) {
            deleteState = {
                kind: "failure",
                message: `${describeErrorCause(error)}。反映されたか記録の一覧を確認してから、再操作してください`,
            };
        } finally {
            if (
                createState.kind === "success" ||
                createState.kind === "failure"
            ) {
                createState = { kind: "idle" };
            }
        }
    }
</script>

{#snippet result(state: ResultState | { kind: "sending" | "confirm" })}
    {#if state.kind === "success" || state.kind === "failure"}
        <p
            id={state.kind === "failure" ? "calorie-bulk-failure" : undefined}
            class="sm:col-span-full {state.kind === 'failure'
                ? errorTextClass
                : leadTextClass}"
            role={state.kind === "failure" ? "alert" : "status"}
            data-testid="calorie-bulk-status"
        >
            {state.message}
        </p>
    {/if}
{/snippet}

<section class={cardClass} aria-labelledby="calorie-bulk-title">
    <h2 id="calorie-bulk-title" class="mb-3 {sectionTitleClass}">一括操作</h2>
    <datalist id="calorie-bulk-item-options">
        {#each items as item (item.id)}<option value={item.name}
            ></option>{/each}
    </datalist>

    <h3 class="mb-2 {subsectionTitleClass}">期間の各日に記録を追加</h3>
    <form
        class="mb-4 grid gap-2 sm:grid-cols-2"
        onsubmit={submitCreate}
        data-testid="calorie-bulk-create-form"
    >
        <label class="grid gap-1 {labelTextClass}">
            開始日
            <input
                bind:value={createStart}
                data-clean-value={savedCreate.start}
                type="date"
                required
                class="w-full {inputClass}"
            />
        </label>
        <label class="grid gap-1 {labelTextClass}">
            終了日
            <input
                bind:value={createEnd}
                data-clean-value={savedCreate.end}
                type="date"
                required
                class="w-full {inputClass}"
            />
        </label>
        <label class="grid content-start gap-1 {labelTextClass}">
            時刻
            <input
                bind:value={createTime}
                data-clean-value={savedCreate.time}
                type="time"
                required
                class="w-full {inputClass}"
            />
        </label>
        <div>
            <label class="grid gap-1 {labelTextClass}">
                品目
                <input
                    bind:value={createItemName}
                    bind:this={createItemEl}
                    oninput={() => (createItemError = "")}
                    aria-invalid={createItemError ? "true" : undefined}
                    aria-describedby={createItemError
                        ? "calorie-bulk-create-item-error"
                        : undefined}
                    data-clean-value={savedCreate.itemName}
                    list="calorie-bulk-item-options"
                    required
                    autocomplete="off"
                    class="w-full {inputClass}"
                />
            </label>
            {#if createItemError}<p
                    id="calorie-bulk-create-item-error"
                    role="alert"
                    class="mt-1 {errorTextClass}"
                >
                    {createItemError}
                </p>{/if}
        </div>
        <label class="grid gap-1 {labelTextClass}">
            数量
            <input
                bind:value={createQuantity}
                data-clean-value={savedCreate.quantity}
                type="number"
                min="0"
                step="1"
                required
                class="w-full {inputClass}"
            />
        </label>
        <div class="flex items-end gap-2">
            <Button
                type="submit"
                variant="primary"
                busy={createState.kind === "sending"}
            >
                一括追加
            </Button>
            <span class="self-center">
                <BusyIndicator
                    busy={createState.kind === "sending"}
                    label="一括追加中"
                />
            </span>
        </div>
        {@render result(createState)}
    </form>

    <h3 class="mb-2 {subsectionTitleClass}">期間内の品目の記録を削除</h3>
    <form
        class="grid gap-2 sm:grid-cols-2"
        onsubmit={submitDelete}
        data-testid="calorie-bulk-delete-form"
    >
        <label class="grid gap-1 {labelTextClass}">
            開始日
            <input
                bind:value={deleteStart}
                data-clean-value={savedDelete.start}
                type="date"
                required
                class="w-full {inputClass}"
            />
        </label>
        <label class="grid gap-1 {labelTextClass}">
            終了日
            <input
                bind:value={deleteEnd}
                data-clean-value={savedDelete.end}
                type="date"
                required
                class="w-full {inputClass}"
            />
        </label>
        <div>
            <label class="grid gap-1 {labelTextClass}">
                品目
                <input
                    bind:value={deleteItemName}
                    bind:this={deleteItemEl}
                    oninput={() => (deleteItemError = "")}
                    aria-invalid={deleteItemError ? "true" : undefined}
                    aria-describedby={deleteItemError
                        ? "calorie-bulk-delete-item-error"
                        : undefined}
                    data-clean-value={savedDelete.itemName}
                    list="calorie-bulk-item-options"
                    required
                    autocomplete="off"
                    class="w-full {inputClass}"
                />
            </label>
            {#if deleteItemError}<p
                    id="calorie-bulk-delete-item-error"
                    role="alert"
                    class="mt-1 {errorTextClass}"
                >
                    {deleteItemError}
                </p>{/if}
        </div>
        <div class="flex items-start gap-2 sm:pt-7">
            <Button
                type="submit"
                variant="danger"
                busy={deleteState.kind === "sending"}
            >
                一括削除
            </Button>
            <span class="self-center">
                <BusyIndicator
                    busy={deleteState.kind === "sending"}
                    label="一括削除中"
                />
            </span>
        </div>
        {@render result(deleteState)}
    </form>
</section>

<ConfirmDialog
    open={deleteState.kind === "confirm"}
    title="記録の一括削除"
    message={pendingDelete
        ? `${pendingDelete.input.startDate}から${pendingDelete.input.endDate}までの「${pendingDelete.itemName}」の記録を削除しますか？`
        : ""}
    confirmLabel="削除"
    variant="danger"
    onConfirm={confirmDelete}
    onCancel={() => {
        if (deleteState.kind === "confirm") deleteState = { kind: "idle" };
    }}
/>
