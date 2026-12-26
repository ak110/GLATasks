<script lang="ts">
    import {
        choiceInputClass,
        choiceLabelClass,
        hintTextClass,
        inlineFieldClass,
        inlineFieldsClass,
        inputClass,
        labelTextClass,
        leadTextClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import ToggleButton from "#lib/components/ui/ToggleButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import {
        buildRrule,
        describeUnselectedWeekday,
        INTERVAL_UNITS,
        WEEKDAY_OPTIONS,
        type RecurrenceFields,
        type StartDate,
    } from "./recurrence-form.ts";

    interface Props {
        fields: RecurrenceFields;
        startDate: StartDate;
        submitLabel: string;
        pending?: boolean;
        onSubmit: (rrule: string) => void;
        onCancel: () => void;
    }

    let {
        fields = $bindable(),
        startDate,
        submitLabel,
        pending = false,
        onSubmit,
        onCancel,
    }: Props = $props();

    const noWeekday = $derived(fields.selectedWeekdays.length === 0);

    function toggleWeekday(code: string) {
        fields.selectedWeekdays = fields.selectedWeekdays.includes(code)
            ? fields.selectedWeekdays.filter((c) => c !== code)
            : [...fields.selectedWeekdays, code];
    }

    function handleSubmit(e: Event) {
        e.preventDefault();
        if (pending) return;
        onSubmit(buildRrule(fields, startDate));
    }
</script>

<form
    onsubmit={handleSubmit}
    class="flex flex-col gap-3"
    data-testid="recurrence-editor"
>
    <!-- pyfltr: allow-comment — 頻度を変えた時に、中央に置いたダイアログごと欄が動かないよう、一番高い毎週の高さを保つ。 -->
    <div
        class="flex min-h-110.5 flex-col gap-3 min-[345px]:min-h-97.5 min-[375px]:min-h-85 min-[390px]:min-h-79.5"
    >
        <div class={inlineFieldsClass}>
            <div class={inlineFieldClass}>
                <label class={labelTextClass} for="recur-freq"> 頻度 </label>
                <select
                    id="recur-freq"
                    bind:value={fields.freq}
                    class={inputClass}
                    data-testid="recur-freq-select"
                >
                    <option value="DAILY">毎日</option>
                    <option value="WEEKLY">毎週</option>
                    <option value="MONTHLY">毎月</option>
                    <option value="YEARLY">毎年</option>
                </select>
            </div>
            <div class={inlineFieldClass}>
                <label class={labelTextClass} for="recur-interval">
                    間隔
                </label>
                <input
                    id="recur-interval"
                    required
                    type="number"
                    min="1"
                    bind:value={fields.interval}
                    class="w-16 {inputClass}"
                />
                <span class="min-w-16 {leadTextClass}">
                    {INTERVAL_UNITS[fields.freq]}
                </span>
            </div>
        </div>

        {#if fields.freq === "WEEKLY"}
            <div>
                <div
                    class="flex flex-wrap gap-1"
                    role="group"
                    aria-label="曜日"
                    aria-describedby={noWeekday
                        ? "recur-weekday-hint"
                        : undefined}
                    data-testid="recur-weekday-group"
                >
                    {#each WEEKDAY_OPTIONS as opt (opt.code)}
                        <ToggleButton
                            onclick={() => toggleWeekday(opt.code)}
                            selected={fields.selectedWeekdays.includes(
                                opt.code,
                            )}
                        >
                            {opt.label}
                        </ToggleButton>
                    {/each}
                </div>
                <!-- pyfltr: allow-comment — 曜日や間隔を変えても欄の位置がずれないよう、文を隠す間も場所を空けておく。幅390px未満では文が2行になる。 -->
                <p
                    id="recur-weekday-hint"
                    class="mt-1 min-h-10.5 min-[390px]:min-h-5 {hintTextClass} {noWeekday
                        ? ''
                        : 'invisible'}"
                >
                    曜日を選ばないと、{describeUnselectedWeekday(
                        fields.interval,
                        startDate,
                    )}に繰り返します
                </p>
            </div>
        {/if}

        {#if fields.freq === "MONTHLY" || fields.freq === "YEARLY"}
            <div class={inlineFieldsClass}>
                {#if fields.freq === "YEARLY"}
                    <div class={inlineFieldClass}>
                        <label class={labelTextClass} for="recur-month">
                            月
                        </label>
                        <input
                            id="recur-month"
                            required
                            type="number"
                            min="1"
                            max="12"
                            bind:value={fields.yearMonth}
                            class="w-16 {inputClass}"
                        />
                    </div>
                {/if}
                <div class={inlineFieldClass}>
                    <label class={labelTextClass} for="recur-day"> 日 </label>
                    <input
                        id="recur-day"
                        required
                        type="number"
                        min="1"
                        max="31"
                        bind:value={fields.monthDay}
                        class="w-16 {inputClass}"
                    />
                </div>
            </div>
        {/if}

        <div class={inlineFieldClass}>
            <label class={labelTextClass} for="recur-time"> 時刻 </label>
            <input
                id="recur-time"
                required
                type="time"
                bind:value={fields.timeStr}
                class={inputClass}
            />
        </div>

        <div
            class="flex flex-col gap-1.5"
            role="radiogroup"
            aria-labelledby="recur-end-label"
        >
            <span id="recur-end-label" class={labelTextClass}> 終了条件 </span>
            <label class={choiceLabelClass}>
                <input
                    class={choiceInputClass}
                    type="radio"
                    bind:group={fields.endCondition}
                    value="never"
                />
                無期限
            </label>
            <label class={choiceLabelClass}>
                <input
                    class={choiceInputClass}
                    type="radio"
                    bind:group={fields.endCondition}
                    value="count"
                />
                回数指定
                <input
                    type="number"
                    min="1"
                    bind:value={fields.count}
                    aria-label="繰り返す回数"
                    disabled={fields.endCondition !== "count"}
                    required
                    class="w-16 {inputClass}"
                />
                回
            </label>
            <label class={choiceLabelClass}>
                <input
                    class={choiceInputClass}
                    type="radio"
                    bind:group={fields.endCondition}
                    value="until"
                />
                日付指定
                <input
                    type="date"
                    bind:value={fields.untilDateStr}
                    aria-label="終了日"
                    disabled={fields.endCondition !== "until"}
                    required
                    class={inputClass}
                />
            </label>
        </div>
    </div>

    <DialogActions busy={pending}>
        <CancelButton onclick={onCancel} />
        <Button
            type="submit"
            busy={pending}
            variant="primary"
            size="lg"
            data-testid="recur-submit-btn"
        >
            {submitLabel}
        </Button>
    </DialogActions>
</form>
