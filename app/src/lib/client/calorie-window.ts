import { MAX_CALORIE_WINDOW_OFFSET } from "#lib/schemas.ts";

export const CALORIE_WINDOW_PARAM = "window";

export function readCalorieWindow(
  searchParams: Pick<URLSearchParams, "getAll">,
): number {
  const values = searchParams.getAll(CALORIE_WINDOW_PARAM);
  if (values.length !== 1 || !/^[0-9]+$/u.test(values[0])) return 0;
  const offset = Number(values[0]);
  return offset <= MAX_CALORIE_WINDOW_OFFSET ? offset : 0;
}
