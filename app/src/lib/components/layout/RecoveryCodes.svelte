<script lang="ts">
    import { onMount } from "svelte";
    import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
    import {
        choiceInputClass,
        choiceLabelClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    let {
        codes,
        busy = false,
        onSaved,
    }: {
        codes: string[];
        busy?: boolean;
        onSaved: () => void | Promise<void>;
    } = $props();
    let savedCodes = $state<string>();
    const displayedCodes = $derived(codes.join("\n"));
    onMount(() => holdUnsavedDraft());
</script>

<section
    aria-label="復旧コード"
    class="my-4 space-y-3"
    data-testid="recovery-codes"
>
    <h2 class={sectionTitleClass}>復旧コードを保存</h2>
    <p>
        再表示できません。安全な場所に保存してください。各コードは1回だけ使えます。
    </p>
    <pre
        class="rounded-control bg-page p-3 text-base break-all whitespace-pre-wrap max-sm:text-sm">{#each codes as code (code)}<span
                class="block pl-4 -indent-4">{code}</span
            >{/each}</pre>
    <label class={choiceLabelClass}>
        <input
            class={choiceInputClass}
            type="checkbox"
            checked={savedCodes === displayedCodes}
            onchange={(event) => {
                savedCodes = event.currentTarget.checked
                    ? displayedCodes
                    : undefined;
            }}
            data-testid="codes-saved"
        />安全な場所に保存済み
    </label>
    <Button
        variant="primary"
        disabled={savedCodes !== displayedCodes}
        {busy}
        onclick={onSaved}
        data-testid="codes-continue"
    >
        続ける
    </Button>
</section>
