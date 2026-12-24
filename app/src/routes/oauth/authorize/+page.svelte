<script lang="ts">
    import { leadTextClass } from "#lib/components/ui/styles.ts";
    import CardPage from "#lib/components/layout/CardPage.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import type { PageData } from "./$types";

    interface Props {
        data: PageData;
    }

    let { data }: Props = $props();

    const errorReasons: Record<string, string> = {
        unknown_client: "このクライアントは登録されていません。",
        invalid_redirect_uri:
            "戻り先のURLがクライアントの登録内容と一致しません。",
    };
</script>

<svelte:head>
    <title>
        {data.error ? "認可リクエストエラー" : "アクセスの許可"} - GLATasks
    </title>
</svelte:head>

{#if data.error}<CardPage title="認可リクエストエラー">
        <p class="text-gray-700 dark:text-gray-200">
            {errorReasons[data.error] ?? "認可リクエストの内容が不正です。"}
            MCPクライアントから接続をやり直してください。
        </p>
    </CardPage>{:else if data.params}<CardPage title="アクセスを許可しますか？">
        <p class="mb-4 text-gray-700 dark:text-gray-200">
            <strong>{data.clientName}</strong>
            が GLATasks のあなたのデータへアクセスしようとしています。
        </p>
        <p class={leadTextClass}>
            リスト・タスク・タイマー・設定の読み書きと、カロリーの記録と品目の読み取りが可能になります。
            心当たりがない場合は許可しないでください。
        </p>
        <form method="POST">
            <DialogActions>
                <Button
                    type="submit"
                    name="decision"
                    value="deny"
                    data-testid="oauth-deny"
                    variant="secondary"
                    size="lg"
                >
                    拒否
                </Button>
                <Button
                    type="submit"
                    name="decision"
                    value="allow"
                    variant="primary"
                    size="lg"
                >
                    許可
                </Button>
            </DialogActions>
        </form>
    </CardPage>{/if}
