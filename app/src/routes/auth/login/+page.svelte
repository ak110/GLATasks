<script lang="ts">
    import {
        fieldLabelClass,
        inputClass,
        leadTextClass,
        linkClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { onMount, untrack } from "svelte";
    import type { ActionData } from "./$types";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import PasskeyAuth from "#lib/components/layout/PasskeyAuth.svelte";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";

    interface Props {
        form: ActionData;
    }

    let { form }: Props = $props();

    const retryAfterSeconds = untrack(() => form?.retryAfterSeconds ?? 0);
    let remaining = $state(retryAfterSeconds);
    let announcement = $state("");
    let counting = $state(false);
    onMount(() => {
        if (!retryAfterSeconds) return;
        const end = performance.now() + retryAfterSeconds * 1000;
        counting = true;
        announcement = `あと${retryAfterSeconds}秒で再び試せます。`;
        const timer = setInterval(() => {
            remaining = Math.max(
                0,
                Math.ceil((end - performance.now()) / 1000),
            );
            if (remaining > 0) return;
            clearInterval(timer);
            announcement = "もう一度試せます。";
        }, 250);
        return () => clearInterval(timer);
    });

    let registerQuery = $derived.by(() => {
        const returnTo = page.url.searchParams.get("returnTo");
        return returnTo ? new URLSearchParams({ returnTo }).toString() : "";
    });
</script>

<svelte:head>
    <title>ログイン - GLATasks</title>
</svelte:head>

<CardPage title="GLATasksにログイン" error={form?.error}>
    <PasskeyAuth mode="login" />
    <a
        href={registerQuery
            ? `${resolve("/auth/recover")}?${registerQuery}`
            : resolve("/auth/recover")}
        class={linkClass}
    >
        パスキーを失った場合の復旧
    </a>
    <div class="border-line my-5 border-t"></div>
    <h2 class="mb-3 {sectionTitleClass}">パスワードでログイン</h2>
    <form method="POST" data-native-post>
        <div class="mb-4">
            <label class={fieldLabelClass} for="user"> ユーザーID </label>
            <input
                id="user"
                name="user"
                type="text"
                required
                defaultValue={form?.user ?? ""}
                autocomplete="username webauthn"
                class="w-full {inputClass}"
            />
        </div>
        <div class="mb-6">
            <label class={fieldLabelClass} for="password"> パスワード </label>
            <input
                id="password"
                name="password"
                type="password"
                required
                autocomplete="current-password"
                class="w-full {inputClass}"
            />
        </div>
        {#if retryAfterSeconds}
            <p
                class="text-body mb-3"
                aria-hidden={counting}
                data-testid="login-wait"
            >
                {remaining > 0
                    ? `あと${remaining}秒で再び試せます。`
                    : "もう一度試せます。"}
            </p>
        {/if}
        <p class="sr-only" role="status">{announcement}</p>
        <Button
            type="submit"
            disabled={counting && remaining > 0}
            variant="primary"
            size="lg"
            class="w-full"
        >
            ログイン
        </Button>
    </form>
    {#snippet footer()}
        <p class={leadTextClass}>
            アカウントをお持ちでない方は
            <a
                href={registerQuery
                    ? `${resolve("/auth/regist_user")}?${registerQuery}`
                    : resolve("/auth/regist_user")}
                class={linkClass}
            >
                登録
            </a>
        </p>
    {/snippet}
</CardPage>
