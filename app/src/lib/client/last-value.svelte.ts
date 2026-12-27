// pyfltr: allow-comment — 接続し直すと全クエリーのデータが一度なくなる。その間も画面の部品を外さず、入力中の内容を保つために、直前の値を返す。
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
