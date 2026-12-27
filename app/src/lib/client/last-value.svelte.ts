// pyfltr: allow-comment — 期間やページの切り替えで次のクエリーを取得する間も、画面の部品を外さず直前の値を返す。
export function createLastValue<T>(
  read: () => T | undefined,
  key?: () => unknown,
) {
  let last = $state.raw<{ key: unknown; value: T }>();
  $effect.pre(() => {
    const currentKey = key?.();
    const value = read();
    if (value !== undefined) {
      last = { key: currentKey, value };
    } else if (last !== undefined && !Object.is(last.key, currentKey)) {
      last = undefined;
    }
  });
  return {
    get current() {
      const value = read();
      if (value !== undefined) return value;
      return last !== undefined && Object.is(last.key, key?.())
        ? last.value
        : undefined;
    },
  };
}
