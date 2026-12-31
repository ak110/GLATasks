<script lang="ts">
    import {
        cardClass,
        subsectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import type { RouterOutputs } from "#lib/client/trpc.ts";

    type Achievement = RouterOutputs["calories"]["summary"]["achievement"];
    type Status = Achievement["days"][number]["status"];

    interface Props {
        achievement: Achievement;
    }

    let { achievement }: Props = $props();

    const statusLabels: Record<Status, string> = {
        achieved: "目標内",
        missed: "目標超過",
        unrated: "判定対象外",
    };

    const dotClasses: Record<Status, string> = {
        achieved: "bg-success",
        missed: "border border-control",
        unrated: "border border-dashed border-control",
    };

    const achieved = $derived(achievement.streakDays > 0);
    const streakText = $derived(
        achievement.streakDays >= achievement.days.length
            ? `${achievement.days.length}日以上`
            : `${achievement.streakDays}日`,
    );

    function formatKcal(value: number): string {
        return value.toLocaleString("ja-JP");
    }

    function dotLabel(day: Achievement["days"][number]): string {
        const average =
            day.averageKcal === null
                ? ""
                : ` 7日平均 ${formatKcal(day.averageKcal)} kcal`;
        return `${day.date}${average} ${statusLabels[day.status]}`;
    }
</script>

<section
    aria-labelledby="calorie-achievement-title"
    class="@container mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 {achieved
        ? 'rounded-block border-success/40 bg-success-quiet text-body border p-4'
        : cardClass}"
    data-testid="calorie-achievement"
    data-achieved={achieved}
>
    <h3 id="calorie-achievement-title" class={subsectionTitleClass}>
        達成状況
    </h3>
    {#if achieved}
        <p class="text-base" data-testid="calorie-achievement-streak">
            <span class="text-2xl font-bold">{streakText}</span>連続で目標内
        </p>
    {/if}
    {#if achievement.latestAverageKcal === null}
        <p class="text-base" data-testid="calorie-achievement-guide">
            記録が7日分たまると判定を始めます
        </p>
    {/if}
    {#if achievement.todayRemainingKcal !== null}
        <p class="text-base" data-testid="calorie-achievement-remaining">
            今日はあと <span class="text-xl font-bold tabular-nums">
                {formatKcal(achievement.todayRemainingKcal)}
            </span> kcal
        </p>
    {/if}
    <div class="ml-auto max-w-full min-w-0">
        <p
            class="text-sub mb-1 text-right text-sm"
            data-testid="calorie-achievement-order"
        >
            昨日 → 28日前<span class="@min-[31.125rem]:hidden">
                （横にスクロール）
            </span>
        </p>
        <ol
            class="flex max-w-full gap-1.5 overflow-x-auto"
            aria-label="直近28日の達成状況"
        >
            {#each achievement.days.toReversed() as day (day.date)}
                <li
                    class={`size-3 shrink-0 rounded-full ${dotClasses[day.status]}`}
                    title={dotLabel(day)}
                    aria-label={dotLabel(day)}
                    data-testid="calorie-achievement-day"
                    data-status={day.status}
                ></li>
            {/each}
        </ol>
    </div>
</section>
