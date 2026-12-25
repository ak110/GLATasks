// pyfltr: allow-comment — 接続し直すと全クエリーのデータが一度なくなる。その間も画面の部品を外さず、入力中の内容を保つために、直前の値を返す。
export function createLastValue<T>(read: () => T | undefined) {
  let last = $state.raw<T>();
  $effect.pre(() => {
    const value = read();
    if (value !== undefined) last = value;
  });
  return {
    get current() {
      return read() ?? last;
    },
  };
}
