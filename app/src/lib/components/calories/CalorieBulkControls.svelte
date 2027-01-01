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
    type BulkFields = { start: string; end: string; itemName: string };
    type BulkForm = BulkFields & {
        itemError: string;
        itemEl?: HTMLInputElement;
    };
    function emptyForm(): BulkForm {
        return { start: "", end: "", itemName: "", itemError: "" };
    }
    const createForm = $state(emptyForm());
    const deleteForm = $state(emptyForm());
    let createTime = $state("");
    let createQuantity = $state("1");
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
        fields: BulkFields;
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

    function validateItem(form: BulkForm) {
        const item = items.find(
            (candidate) => candidate.name === form.itemName,
        );
        form.itemError = item ? "" : ITEM_ERROR;
        if (!item) form.itemEl?.focus();
        return item;
    }

    function clearCreateSuccess() {
        if (createState.kind === "success") createState = { kind: "idle" };
    }

    function clearDeleteSuccess() {
        if (deleteState.kind === "success") deleteState = { kind: "idle" };
    }

    async function submitCreate(event: SubmitEvent) {
        event.preventDefault();
        if (createState.kind === "sending") return;
        clearCreateSuccess();
        const item = validateItem(createForm);
        const quantity = Number(createQuantity);
        if (!item || !Number.isInteger(quantity) || quantity < 0) return;
        const input = {
            startDate: toApiDate(createForm.start),
            endDate: toApiDate(createForm.end),
            timeOfDay: createTime,
            itemId: item.id,
            quantity,
            ...getDeviceTimeZone(),
        };
        const fields = {
            start: createForm.start,
            end: createForm.end,
            time: createTime,
            itemName: createForm.itemName,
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
        clearDeleteSuccess();
        const item = validateItem(deleteForm);
        if (!item) return;
        deleteState = {
            kind: "confirm",
            itemName: deleteForm.itemName,
            fields: {
                start: deleteForm.start,
                end: deleteForm.end,
                itemName: deleteForm.itemName,
            },
            input: {
                startDate: toApiDate(deleteForm.start),
                endDate: toApiDate(deleteForm.end),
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

{#snippet dateFields(form: BulkForm, saved: BulkFields)}
    <label class="grid gap-1 {labelTextClass}">
        開始日
        <input
            bind:value={form.start}
            data-clean-value={saved.start}
            type="date"
            required
            class="w-full {inputClass}"
        />
    </label>
    <label class="grid gap-1 {labelTextClass}">
        終了日
        <input
            bind:value={form.end}
            data-clean-value={saved.end}
            type="date"
            required
            class="w-full {inputClass}"
        />
    </label>
{/snippet}

{#snippet itemField(form: BulkForm, saved: BulkFields, errorId: string)}
    <div>
        <label class="grid gap-1 {labelTextClass}">
            品目
            <input
                bind:value={form.itemName}
                bind:this={form.itemEl}
                oninput={() => (form.itemError = "")}
                aria-invalid={form.itemError ? "true" : undefined}
                aria-describedby={form.itemError ? errorId : undefined}
                data-clean-value={saved.itemName}
                list="calorie-bulk-item-options"
                required
                autocomplete="off"
                class="w-full {inputClass}"
            />
        </label>
        {#if form.itemError}<p
                id={errorId}
                role="alert"
                class="mt-1 {errorTextClass}"
            >
                {form.itemError}
            </p>{/if}
    </div>
{/snippet}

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
        oninvalidcapture={clearCreateSuccess}
        data-testid="calorie-bulk-create-form"
    >
        {@render dateFields(createForm, savedCreate)}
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
        {@render itemField(
            createForm,
            savedCreate,
            "calorie-bulk-create-item-error",
        )}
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
        oninvalidcapture={clearDeleteSuccess}
        data-testid="calorie-bulk-delete-form"
    >
        {@render dateFields(deleteForm, savedDelete)}
        {@render itemField(
            deleteForm,
            savedDelete,
            "calorie-bulk-delete-item-error",
        )}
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
