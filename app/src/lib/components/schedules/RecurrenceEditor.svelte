<script lang="ts">
    import {
        choiceInputClass,
        choiceLabelClass,
        inputClass,
        labelTextClass,
        leadTextClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import ToggleButton from "#lib/components/ui/ToggleButton.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import {
        pad2,
        SCHEDULE_TIMEZONE,
        SCHEDULE_UTC_OFFSET_MS,
    } from "#lib/date-time.ts";

    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import { RRule, rrulestr, datetime } from "rrule";
    import type { Weekday } from "rrule";
    import type { RouterInputs } from "#lib/client/trpc.ts";
    import type { ScheduleInfo } from "#lib/types.ts";

    interface Props {
        value: ScheduleInfo | null;
        pending?: boolean;
        onSubmit: (
            input: Pick<RouterInputs["schedules"]["create"], "rrule">,
            isCurrent: () => boolean,
        ) => void;
        draft?: string;
    }

    let {
        value,
        pending = false,
        onSubmit,
        draft = $bindable(""),
    }: Props = $props();

    type FreqOption = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
    type EndCondition = "never" | "count" | "until";

    const FREQ_TO_RRULE = {
        DAILY: RRule.DAILY,
        WEEKLY: RRule.WEEKLY,
        MONTHLY: RRule.MONTHLY,
        YEARLY: RRule.YEARLY,
    } as const;
    const RRULE_TO_FREQ: Record<number, FreqOption> = {
        [RRule.DAILY]: "DAILY",
        [RRule.WEEKLY]: "WEEKLY",
        [RRule.MONTHLY]: "MONTHLY",
        [RRule.YEARLY]: "YEARLY",
    };

    const WEEKDAY_OPTIONS: { code: string; label: string }[] = [
        { code: "MO", label: "月" },
        { code: "TU", label: "火" },
        { code: "WE", label: "水" },
        { code: "TH", label: "木" },
        { code: "FR", label: "金" },
        { code: "SA", label: "土" },
        { code: "SU", label: "日" },
    ];

    const WEEKDAY_CODE_TO_RRULE: Record<string, Weekday> = {
        MO: RRule.MO,
        TU: RRule.TU,
        WE: RRule.WE,
        TH: RRule.TH,
        FR: RRule.FR,
        SA: RRule.SA,
        SU: RRule.SU,
    };

    let freq = $state<FreqOption>("WEEKLY");
    let interval = $state(1);
    let selectedWeekdays = $state<string[]>([]);
    let monthDay = $state(1);
    let yearMonth = $state(1);
    let timeStr = $state("09:00");
    let endCondition = $state<EndCondition>("never");
    let count = $state(10);
    let untilDateStr = $state("");

    let dtstartDate = $state(getTokyoTodayParts());

    /**
     * ブラウザのタイムゾーンに依存せず、Asia/Tokyoの暦日（年・月・日）を取得する。
     * `new Date().getFullYear()`等はブラウザTZ依存でAsia/Tokyoとずれ得るため使用しない。
     */
    function getTokyoTodayParts(): {
        year: number;
        month: number;
        day: number;
    } {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: SCHEDULE_TIMEZONE,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).formatToParts(new Date());
        const get = (type: string) =>
            Number(parts.find((p) => p.type === type)!.value);
        return { year: get("year"), month: get("month"), day: get("day") };
    }

    function formatDateInput(d: Date): string {
        return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }

    function formatUntilUtc(d: Date): string {
        const utcMs = d.getTime() - SCHEDULE_UTC_OFFSET_MS;
        return new Date(utcMs)
            .toISOString()
            .replace(/[-:]/g, "")
            .replace(/\.\d{3}Z$/, "Z");
    }

    function loadFromValue(v: ScheduleInfo) {
        const rule = rrulestr(v.rrule, { tzid: SCHEDULE_TIMEZONE });
        if (!(rule instanceof RRule)) return;
        const o = rule.options;
        freq = RRULE_TO_FREQ[o.freq] ?? "WEEKLY";
        interval = o.interval;
        selectedWeekdays = (o.byweekday ?? []).map(
            (w) => WEEKDAY_OPTIONS[w]!.code,
        );
        const bymonthday = o.bymonthday ?? [];
        if (bymonthday.length > 0) monthDay = bymonthday[0]!;
        const bymonth = o.bymonth ?? [];
        if (bymonth.length > 0) yearMonth = bymonth[0]!;
        timeStr = `${pad2(o.dtstart.getUTCHours())}:${pad2(o.dtstart.getUTCMinutes())}`;
        dtstartDate = {
            year: o.dtstart.getUTCFullYear(),
            month: o.dtstart.getUTCMonth() + 1,
            day: o.dtstart.getUTCDate(),
        };
        if (o.count) {
            endCondition = "count";
            count = o.count;
        } else if (o.until) {
            endCondition = "until";
            untilDateStr = formatDateInput(o.until);
        } else {
            endCondition = "never";
        }
    }

    $effect(() => {
        if (value) loadFromValue(value);
    });

    function toggleWeekday(code: string) {
        selectedWeekdays = selectedWeekdays.includes(code)
            ? selectedWeekdays.filter((c) => c !== code)
            : [...selectedWeekdays, code];
    }

    function buildRruleString(): string {
        const [hourStr, minuteStr] = timeStr.split(":");
        const hour = Number(hourStr);
        const minute = Number(minuteStr);
        const dtstart = datetime(
            dtstartDate.year,
            dtstartDate.month,
            dtstartDate.day,
            hour,
            minute,
            0,
        );

        const options: ConstructorParameters<typeof RRule>[0] = {
            freq: FREQ_TO_RRULE[freq],
            interval,
            dtstart,
            tzid: SCHEDULE_TIMEZONE,
        };
        if (freq === "WEEKLY" && selectedWeekdays.length > 0) {
            options.byweekday = selectedWeekdays.map(
                (code) => WEEKDAY_CODE_TO_RRULE[code]!,
            );
        }
        if (freq === "MONTHLY") {
            options.bymonthday = [monthDay];
        }
        if (freq === "YEARLY") {
            options.bymonth = [yearMonth];
            options.bymonthday = [monthDay];
        }
        if (endCondition === "count") {
            options.count = count;
        }

        const rule = new RRule(options);
        let rruleStr = rule.toString();

        if (endCondition === "until" && untilDateStr) {
            const [y, m, d] = untilDateStr.split("-").map(Number);
            const untilLocal = datetime(y!, m!, d!, 23, 59, 59);
            const untilUtc = formatUntilUtc(untilLocal);
            rruleStr = rruleStr.replace(
                /^(RRULE:.*)$/m,
                (line) => `${line};UNTIL=${untilUtc}`,
            );
        }
        return rruleStr;
    }

    $effect(() => {
        draft = JSON.stringify([
            freq,
            interval,
            selectedWeekdays,
            yearMonth,
            monthDay,
            timeStr,
            endCondition,
            count,
            untilDateStr,
        ]);
    });

    function handleSubmit(e: Event) {
        e.preventDefault();
        if (pending) return;
        const rrule = buildRruleString();
        onSubmit({ rrule }, () => rrule === buildRruleString());
    }
</script>

<form
    onsubmit={handleSubmit}
    class="flex flex-col gap-3"
    data-testid="recurrence-editor"
>
    <div class="flex items-center gap-2">
        <label class={labelTextClass} for="recur-freq"> 頻度 </label>
        <select
            id="recur-freq"
            bind:value={freq}
            class={inputClass}
            data-testid="recur-freq-select"
        >
            <option value="DAILY">毎日</option>
            <option value="WEEKLY">毎週</option>
            <option value="MONTHLY">毎月</option>
            <option value="YEARLY">毎年</option>
        </select>
        <label class={labelTextClass} for="recur-interval"> 間隔 </label>
        <input
            id="recur-interval"
            type="number"
            min="1"
            bind:value={interval}
            class="w-16 {inputClass}"
        />
        <span class={leadTextClass}>回ごと</span>
    </div>

    {#if freq === "WEEKLY"}
        <div class="flex flex-wrap gap-1" data-testid="recur-weekday-group">
            {#each WEEKDAY_OPTIONS as opt (opt.code)}
                <ToggleButton
                    onclick={() => toggleWeekday(opt.code)}
                    selected={selectedWeekdays.includes(opt.code)}
                >
                    {opt.label}
                </ToggleButton>
            {/each}
        </div>
    {/if}

    {#if freq === "MONTHLY" || freq === "YEARLY"}
        <div class="flex items-center gap-2">
            {#if freq === "YEARLY"}
                <label class={labelTextClass} for="recur-month"> 月 </label>
                <input
                    id="recur-month"
                    type="number"
                    min="1"
                    max="12"
                    bind:value={yearMonth}
                    class="w-16 {inputClass}"
                />
            {/if}
            <label class={labelTextClass} for="recur-day"> 日 </label>
            <input
                id="recur-day"
                type="number"
                min="1"
                max="31"
                bind:value={monthDay}
                class="w-16 {inputClass}"
            />
        </div>
    {/if}

    <div class="flex items-center gap-2">
        <label class={labelTextClass} for="recur-time"> 時刻 </label>
        <input
            id="recur-time"
            type="time"
            bind:value={timeStr}
            class={inputClass}
        />
    </div>

    <div class="flex flex-col gap-1.5">
        <span class={labelTextClass}> 終了条件 </span>
        <label class={choiceLabelClass}>
            <input
                class={choiceInputClass}
                type="radio"
                bind:group={endCondition}
                value="never"
            />
            無期限
        </label>
        <label class={choiceLabelClass}>
            <input
                class={choiceInputClass}
                type="radio"
                bind:group={endCondition}
                value="count"
            />
            回数指定
            <input
                type="number"
                min="1"
                bind:value={count}
                disabled={endCondition !== "count"}
                required
                class="w-16 {inputClass}"
            />
            回
        </label>
        <label class={choiceLabelClass}>
            <input
                class={choiceInputClass}
                type="radio"
                bind:group={endCondition}
                value="until"
            />
            日付指定
            <input
                type="date"
                bind:value={untilDateStr}
                disabled={endCondition !== "until"}
                required
                class={inputClass}
            />
        </label>
    </div>

    <DialogActions>
        <BusyIndicator busy={pending} label="保存中" />
        <CancelButton />
        <Button
            type="submit"
            disabled={pending}
            variant="primary"
            size="lg"
            data-testid="recur-submit-btn"
        >
            {value === null ? "追加" : "保存"}
        </Button>
    </DialogActions>
</form>
