<script lang="ts">
    import {
        fieldLabelClass,
        hintTextClass,
        inputClass,
        leadTextClass,
        linkClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import type { ActionData } from "./$types";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import PasskeyAuth from "#lib/components/layout/PasskeyAuth.svelte";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { MIN_PASSWORD_LENGTH } from "#lib/schemas.ts";

    interface Props {
        form: ActionData;
    }

    let { form }: Props = $props();

    let registered = $state(false);
    let loginQuery = $derived.by(() => {
        const returnTo = page.url.searchParams.get("returnTo");
        return returnTo ? new URLSearchParams({ returnTo }).toString() : "";
    });
</script>

<svelte:head>
    <title>ユーザー登録 - GLATasks</title>
</svelte:head>

<CardPage title="GLATasksに登録" error={registered ? undefined : form?.error}>
    <PasskeyAuth mode="register" onRegistered={() => (registered = true)} />
    {#if !registered}
        <div class="border-line my-5 border-t"></div>
        <h2 class="mb-3 {sectionTitleClass}">パスワードで登録</h2>
        <form method="POST" data-native-post>
            <div class="mb-4">
                <label class={fieldLabelClass} for="user_id">
                    ユーザーID
                </label>
                <input
                    id="user_id"
                    name="user_id"
                    type="text"
                    required
                    defaultValue={form?.user ?? ""}
                    autocomplete="username"
                    class="w-full {inputClass}"
                />
            </div>
            <div class="mb-4">
                <label class={fieldLabelClass} for="password">
                    パスワード
                </label>
                <input
                    id="password"
                    name="password"
                    type="password"
                    required
                    minlength={MIN_PASSWORD_LENGTH}
                    aria-describedby="password-hint"
                    autocomplete="new-password"
                    class="w-full {inputClass}"
                />
                <p id="password-hint" class="mt-1 {hintTextClass}">
                    {MIN_PASSWORD_LENGTH}文字以上で入力してください。
                </p>
            </div>
            <div class="mb-6">
                <label class={fieldLabelClass} for="password_confirm">
                    パスワード（確認）
                </label>
                <input
                    id="password_confirm"
                    name="password_confirm"
                    type="password"
                    required
                    autocomplete="new-password"
                    class="w-full {inputClass}"
                />
            </div>
            <Button type="submit" variant="primary" size="lg" class="w-full">
                登録
            </Button>
        </form>
    {/if}
    {#snippet footer()}
        {#if !registered}
            <p class={leadTextClass}>
                アカウントをお持ちの方は
                <a
                    href={loginQuery
                        ? `${resolve("/auth/login")}?${loginQuery}`
                        : resolve("/auth/login")}
                    class={linkClass}
                >
                    ログイン
                </a>
            </p>
        {/if}
    {/snippet}
</CardPage>
