<script lang="ts">
    import {
        inputClass,
        labelTextClass,
        leadTextClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import type { RouterInputs } from "#lib/client/trpc.ts";

    interface Props {
        goalKcal: number;
        onSaveGoal: (
            goalKcal: NonNullable<
                RouterInputs["users"]["updatePreferences"]["calorieGoalKcal"]
            >,
        ) => unknown;
    }

    let { goalKcal, onSaveGoal }: Props = $props();

    function handleGoalSubmit(event: SubmitEvent) {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const value = Number(new FormData(form).get("goalKcal"));
        if (Number.isInteger(value) && value > 0) void onSaveGoal(value);
    }
</script>

<form class="flex flex-wrap items-center gap-2" onsubmit={handleGoalSubmit}>
    <label for="calorie-goal" class={labelTextClass}> 1日目標 </label>
    <input
        id="calorie-goal"
        name="goalKcal"
        required
        type="number"
        min="1"
        step="1"
        value={goalKcal}
        data-clean-value={goalKcal}
        class="w-24 text-right {inputClass}"
    />
    <span class={leadTextClass}>kcal</span>
    <Button type="submit" variant="secondary">保存</Button>
</form>
