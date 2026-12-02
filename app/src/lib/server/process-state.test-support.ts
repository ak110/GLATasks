// pyfltr: allow-comment — モジュール再評価を試すケース内で状態を共有し、ケース間で分離する。
// pyfltr: allow-comment — 周期処理は削除前に停止するか、テストの仮想時計で取り消す。
export function forgetProcessState(...names: string[]): void {
  for (const name of names)
    Reflect.deleteProperty(
      globalThis,
      Symbol.for(`glatasks.server.state.${name}`),
    );
}
