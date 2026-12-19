# 画面状態と共有モジュール

実装担当は画面を更新しても利用者の操作状態を保ち、サーバーと同じ処理結果を表示する。

## TanStack Query 楽観的更新

楽観追加・更新するリストの`{#each}` keyには`id`を直接渡さず、仮IDから実IDへ書き換わっても変わらない`_key`を渡す。
Svelteはkey値の変化でコンポーネントインスタンスを再生成するため、`id`直接渡しはサーバー応答で実IDに置き換わったタイミングでメニュー開閉等の`$state`を初期化する。

画面固有の状態がAPI契約に混じらないよう、`_key`はクライアントキャッシュで付与する。
`app/src/lib/types.ts`は`RouterOutputs`から導く画面側の型と、この楽観的更新用の型を定義する。

## サーバー・クライアント共有モジュール

異なる実行環境でも同じモジュールを解決できるようにする。
`#lib/*`は正式なworkspaceパッケージである`app/package.json`の`imports`で定義する。
共有モジュールには`#lib/<path>.<ext>`を使い、既存の`$lib/*`参照も同形式へ置換する。
静的import、動的import、Vitestのmock指定には実体の拡張子を含める（`#lib/text-split.ts`、`#lib/client/ui/toast-store.svelte.ts`、`#lib/components/ui/Toast.svelte`など）。
`$app/*`はSvelteKitが提供するモジュールであり、`#lib/*`とは別に扱う。

サーバー・クライアント両方から参照する純粋関数は`#lib`直下に置く。
片側での再実装によるずれを防ぐため、サーバー固有モジュールからは共有関数をre-exportする。
サーバー・クライアント両方参照の対象外は次の実装群とする。
クライアント側専用（`.svelte.ts`のrune状態管理等）と、サーバー側が異なる実装を持つもの（`base64.ts`の`Buffer.from`版等）。

<例>

タスクテキスト分割の`splitTitle` / `splitNotes`は`#lib/text-split.ts`で定義する。
`#lib/server/api/common.ts`は両関数をre-exportする。

</例>

## ルーティング命名規約

公開URLとブラウザー上の画面名で遷移先を識別できるようにする。
ファイル・ディレクトリ名が`.`または`_`で始まる場合、SvelteKitはこれらの名前を持つパスをprivate扱いしルート対象から除外する。
公開する必要があれば`[x+<hex>]`エスケープ構文でディレクトリ名を表現する（例: `/.well-known/foo`は`src/routes/[x+2e]well-known/foo/+server.ts`）。

`+page.svelte`を追加する時は、`<svelte:head>`で「<画面名> - GLATasks」の`<title>`を付ける。
タブと履歴で画面を見分けるためであり、画面名にはヘッダーのナビゲーションのラベルか画面の見出しを使う。
表示状態で見出しが変わる画面は、題名も同じ条件で切り替える（`/oauth/authorize`を参照）。

## 内部リンクの解決

ベースパスを反映した遷移先を使う。

内部リンク用の`<a href="/...">`・`goto("/...")`は`$app/paths`の`resolve()`経由で書く。
`<!-- svelte-ignore -->`HTMLコメントは`svelte/no-navigation-without-resolve`ルールには作用しないため、`resolve()`を利用できない場合は`<button type="button" onclick>`等のbutton要素へ置換する。

## rune使用時のファイル拡張子

Svelteコンパイラがruneを処理できるよう、rune（`$state`・`$effect`等）を使うユーティリティは`.svelte.ts`拡張子で作成する。
プレーンな`.ts`ではSvelteコンパイラがrune構文を解釈しない。
runeを使うcontrollerとストアは、各ドメインの配置に合わせて`.svelte.ts`へ置く。
クライアント専用モジュールは`app/src/lib/client/`へ置き、共有の純粋関数は`app/src/lib/`へ置く。

## D&D 並び替えユーティリティ

マウス・タッチ・ペンの入力で並び替えの挙動をそろえるため、並び替え可能なリストには共通D&Dユーティリティを利用する。
状態・操作関数の仕様は共通D&Dモジュールのexportを参照する。
Pointer Events APIへ統一することで、マウス・タッチ・ペンの全入力をブラウザ標準の単一APIで扱える。
