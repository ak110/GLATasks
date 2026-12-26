<script lang="ts">
    import {
        cardClass,
        errorTextClass,
        leadTextClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import { buttonClass } from "#lib/components/ui/button.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import type { RouterInputs, RouterOutputs } from "#lib/client/trpc.ts";
    import { formatLocalMinute } from "#lib/date-time.ts";
    import {
        exportCalorieItemsCsv,
        exportCalorieRecordsCsv,
        parseCalorieItemsCsv,
        parseCalorieRecordsCsv,
    } from "#lib/calorie-csv.ts";
    import { describeErrorCause } from "#lib/client/ui/extract-error-message.ts";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";

    type Item = RouterOutputs["calories"]["items"][number];
    type RecordRow = RouterOutputs["calories"]["allRecords"][number];
    interface Props {
        items: Item[];
        onExportRecords: () => Promise<RecordRow[]>;
        onImportItems: (
            rows: RouterInputs["calories"]["importItems"]["rows"],
        ) => Promise<
            Pick<RouterOutputs["calories"]["importItems"], "added" | "updated">
        >;
        onImportRecords: (
            rows: RouterInputs["calories"]["importRecords"]["rows"],
        ) => Promise<Pick<RouterOutputs["calories"]["importRecords"], "added">>;
    }

    let { items, onExportRecords, onImportItems, onImportRecords }: Props =
        $props();
    let section = $state<HTMLElement>();
    type Rows = RouterInputs["calories"]["importRecords"]["rows"];
    type ItemRows = RouterInputs["calories"]["importItems"]["rows"];
    type ImportState =
        | { kind: "idle" }
        | { kind: "reading"; id: symbol }
        | { kind: "confirm"; id: symbol; rows: Rows }
        | {
              kind: "confirmItems";
              id: symbol;
              rows: ItemRows;
              overwritten: number;
          }
        | { kind: "sendingItems"; id: symbol }
        | { kind: "sendingRecords"; id: symbol; rows: Rows }
        | { kind: "success" | "failure"; message: string };
    let importState = $state<ImportState>({ kind: "idle" });
    let exportState = $state<
        { kind: "idle" | "sending" } | { kind: "failure"; message: string }
    >({ kind: "idle" });
    const busy = $derived(
        importState.kind === "sendingItems" ||
            importState.kind === "sendingRecords",
    );
    const resultMessage = $derived(
        importState.kind === "success" || importState.kind === "failure"
            ? importState.message
            : "",
    );

    function showError(error: unknown, sent = false) {
        importState = {
            kind: "failure",
            message: `${describeErrorCause(error)}。${
                sent
                    ? "反映されたか記録・品目の一覧を確認してから、再操作してください"
                    : "CSVファイルを確認し、選び直してください"
            }`,
        };
    }

    // pyfltr: allow-comment — 応答を待つ間に別の欄や画面の別の場所へ移った利用者の表示は動かさない。その時の失敗は、送信側の`meta.failureShownIn`が共通の通知で伝える。
    function revealResult(element: HTMLElement) {
        if (!section) return;
        const { top, bottom } = section.getBoundingClientRect();
        const focused = document.activeElement;
        const leftSection =
            top >= window.innerHeight ||
            bottom <= 0 ||
            (focused !== document.body && !section.contains(focused));
        if (!leftSection) element.scrollIntoView({ block: "nearest" });
    }

    function download(csv: string, filename: string) {
        const url = URL.createObjectURL(
            new Blob([csv], { type: "text/csv;charset=utf-8" }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
    }

    async function importItems(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file || busy) return;
        const id = Symbol();
        importState = { kind: "reading", id };
        let rows: ItemRows;
        try {
            rows = parseCalorieItemsCsv(await file.text());
        } catch (error) {
            if (importState.kind === "reading" && importState.id === id)
                showError(error);
            return;
        } finally {
            input.value = "";
        }
        if (importState.kind !== "reading" || importState.id !== id) return;
        const overwritten = rows.filter((row) =>
            items.some(
                (item) =>
                    item.name === row.name &&
                    (item.kcal !== row.kcal || item.note !== row.note),
            ),
        ).length;
        if (overwritten > 0)
            importState = { kind: "confirmItems", id, rows, overwritten };
        else await sendItems(id, rows);
    }

    async function sendItems(id: symbol, rows: ItemRows) {
        importState = { kind: "sendingItems", id };
        try {
            const result = await onImportItems(rows);
            importState = {
                kind: "success",
                message: `品目を${result.added}件追加し、${result.updated}件更新しました。`,
            };
        } catch (error) {
            showError(error, true);
        }
    }

    async function chooseRecords(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file || busy) return;
        const id = Symbol();
        importState = { kind: "reading", id };
        try {
            const rows = parseCalorieRecordsCsv(await file.text());
            if (importState.kind === "reading" && importState.id === id)
                importState = { kind: "confirm", id, rows };
        } catch (error) {
            if (importState.kind === "reading" && importState.id === id)
                showError(error);
        } finally {
            input.value = "";
        }
    }

    async function confirmRecords() {
        if (importState.kind !== "confirm") return;
        const request = { ...importState, kind: "sendingRecords" as const };
        importState = request;
        try {
            const result = await onImportRecords(request.rows);
            importState = {
                kind: "success",
                message: `記録を${result.added}件追加しました。`,
            };
        } catch (error) {
            showError(error, true);
        }
    }
    async function exportRecords() {
        if (exportState.kind === "sending") return;
        exportState = { kind: "sending" };
        try {
            const records = await onExportRecords();
            download(
                exportCalorieRecordsCsv(
                    records.map((record) => ({
                        consumed_at: formatLocalMinute(record.consumedAt),
                        item_name: record.itemName,
                        quantity: record.quantity,
                        temporary: record.temporary,
                    })),
                ),
                "カロリー記録.csv",
            );
            exportState = { kind: "idle" };
        } catch (error) {
            exportState = {
                kind: "failure",
                message: `${describeErrorCause(error)}。時間をおいて再取得するには、記録をエクスポートしてください`,
            };
        }
    }
</script>

<section
    bind:this={section}
    class={cardClass}
    aria-labelledby="calorie-csv-title"
>
    <h2 id="calorie-csv-title" class="mb-3 {sectionTitleClass}">CSV</h2>
    <p class="mb-3 {leadTextClass}">
        移行時は品目CSVを先に取り込み、その後に記録CSVを取り込んでください。
    </p>
    <div class="flex flex-wrap gap-2">
        <Button
            onclick={() =>
                download(exportCalorieItemsCsv(items), "カロリー品目.csv")}
            variant="secondary"
        >
            品目をエクスポート
        </Button>
        <Button
            onclick={exportRecords}
            disabled={exportState.kind === "sending"}
            variant="secondary"
        >
            記録をエクスポート
        </Button>
        <BusyIndicator
            busy={exportState.kind === "sending"}
            label="記録を取得中"
        />
        <label
            class="{buttonClass('secondary')} {busy
                ? 'cursor-not-allowed opacity-50'
                : ''}"
        >
            品目をインポート
            <input
                type="file"
                disabled={busy}
                accept=".csv,text/csv"
                onchange={importItems}
                class="sr-only"
                data-testid="calorie-items-import"
            />
        </label>
        <label
            class="{buttonClass('secondary')} {busy
                ? 'cursor-not-allowed opacity-50'
                : ''}"
        >
            記録をインポート
            <input
                type="file"
                disabled={busy}
                accept=".csv,text/csv"
                onchange={chooseRecords}
                class="sr-only"
                data-testid="calorie-records-import"
            />
        </label>
        <BusyIndicator {busy} label="取り込み中" />
    </div>
    {#if exportState.kind === "failure"}<p
            {@attach revealResult}
            id="calorie-csv-export-failure"
            class="mt-3 scroll-my-4 {errorTextClass}"
            role="alert"
        >
            {exportState.message}
        </p>{/if}
    {#if resultMessage}<p
            {@attach revealResult}
            id={importState.kind === "failure"
                ? "calorie-csv-failure"
                : undefined}
            class="mt-3 scroll-my-4 {importState.kind === 'failure'
                ? errorTextClass
                : leadTextClass}"
            role={importState.kind === "failure" ? "alert" : "status"}
        >
            {resultMessage}
        </p>{/if}
</section>

<ConfirmDialog
    open={importState.kind === "confirm"}
    confirmDisabled={busy}
    title="記録CSVのインポート"
    message="記録CSVは既存の記録へ追記されます。同じCSVを再度取り込むと記録が重複します。取り込みますか？"
    confirmLabel="取り込む"
    onConfirm={confirmRecords}
    onCancel={() => {
        if (importState.kind === "confirm") importState = { kind: "idle" };
    }}
/>

<ConfirmDialog
    open={importState.kind === "confirmItems"}
    title="品目CSVのインポート"
    message={importState.kind === "confirmItems"
        ? `登録済みの品目${importState.overwritten}件のkcalと備考を、CSVの内容で上書きします。元に戻せません。取り込みますか？`
        : ""}
    confirmLabel="上書き"
    variant="danger"
    onConfirm={() => {
        if (importState.kind === "confirmItems")
            void sendItems(importState.id, importState.rows);
    }}
    onCancel={() => {
        if (importState.kind === "confirmItems") importState = { kind: "idle" };
    }}
/>
