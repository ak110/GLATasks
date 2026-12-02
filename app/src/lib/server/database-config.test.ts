import { afterEach, expect, it, vi } from "vitest";

import { getDatabaseUrl } from "../../../scripts/database-config.mjs";

afterEach(() => vi.unstubAllEnvs());

it("分離したユーザー名とパスワードのパーセント記号を変えずに渡す", () => {
  vi.stubEnv("DATABASE_URL", "mysql://db.invalid/glatasks");
  vi.stubEnv("DB_APP_USER", "test%user");
  vi.stubEnv("DB_APP_PASSWORD", "test%41:?#@");

  const url = new URL(getDatabaseUrl());
  expect(decodeURIComponent(url.username)).toBe("test%user");
  expect(decodeURIComponent(url.password)).toBe("test%41:?#@");
});

it("資格情報付きの試験用URLは分離設定で上書きしない", () => {
  const value = "mysql://fixture:dummy@db.invalid/glatasks";
  vi.stubEnv("DATABASE_URL", value);
  vi.stubEnv("DB_APP_USER", "other-user");
  vi.stubEnv("DB_APP_PASSWORD", "other-password");

  expect(getDatabaseUrl()).toBe(value);
});
