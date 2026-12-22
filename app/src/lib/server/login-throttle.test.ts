import { describe, expect, it } from "vitest";
import {
  createLoginThrottle,
  loginSource,
  unknownAccount,
  type Admission,
} from "#lib/server/login-throttle.ts";

type Admit = ReturnType<typeof createLoginThrottle>;

function admitted(admission: Admission) {
  if (!admission.admitted) throw new Error("照合を許すはずの要求が断られた");
  return admission;
}

function failTimes(
  admit: Admit,
  source: string,
  account: string,
  times: number,
) {
  let now = 0;
  let wait = 0;
  for (let i = 0; i < times; i++) {
    now += wait;
    wait = admitted(admit(source, account, now)).failed();
  }
  return { now, wait };
}

describe("パスワードの失敗が続いた時の待ち", () => {
  it("5回までは待たせず、以後は1秒から倍に延ばして60秒で止める", () => {
    const admit = createLoginThrottle();
    let now = 0;
    const waits: number[] = [];
    for (let i = 0; i < 13; i++) {
      const wait = admitted(admit("s", "a", now)).failed();
      waits.push(wait / 1000);
      if (wait > 0)
        expect(admit("s", "a", now + wait - 1)).toEqual({
          admitted: false,
          retryAfterMs: 1,
        });
      now += wait;
    }
    expect(waits).toEqual([0, 0, 0, 0, 1, 2, 4, 8, 16, 32, 60, 60, 60]);
  });

  it("別の接続元が期限の直後ごとに失敗を続けても、本人は最初の試行から60秒以内に照合される", () => {
    const admit = createLoginThrottle();
    const { now, wait } = failTimes(admit, "attacker", "a", 12);
    expect(wait).toBe(60_000);
    let attackerNext = now + wait;
    const start = attackerNext + 1;
    admitted(admit("attacker", "a", attackerNext)).failed();
    attackerNext += 60_000;

    const first = admit("owner", "a", start);
    if (first.admitted) throw new Error("待ちが始まっていない");
    expect(first.retryAfterMs).toBeLessThanOrEqual(60_000);
    const deadline = start + first.retryAfterMs;
    for (let t = start + 1000; t < deadline; t += 1000) {
      if (t >= attackerNext) {
        admitted(admit("attacker", "a", t)).failed();
        attackerNext = t + 60_000;
      }
      expect(admit("owner", "a", t)).toEqual({
        admitted: false,
        retryAfterMs: deadline - t,
      });
    }
    for (let i = 0; i < 20; i++) {
      const other = admit(`attacker-${i}`, "a", deadline);
      if (other.admitted) other.failed();
    }
    admitted(admit("owner", "a", deadline)).succeeded();
  });

  it("並べて送った要求も照合の前に数える", () => {
    const admit = createLoginThrottle();
    const results = Array.from({ length: 20 }, () => admit("s", "a", 0));
    expect(results.filter(({ admitted }) => admitted)).toHaveLength(5);
  });

  it("正しいログインは同じ接続元から何度続けても待たせず、以前の失敗は残す", () => {
    const admit = createLoginThrottle();
    for (let i = 0; i < 50; i++) admitted(admit("s", "me", i)).succeeded();
    for (let i = 0; i < 4; i++) {
      admitted(admit("s", "victim", 100 + i)).failed();
      admitted(admit("s", "me", 100 + i)).succeeded();
    }
    expect(admitted(admit("s", "other", 200)).failed()).toBe(1000);
    admitted(admit("s", "me", 1200)).succeeded();
    admitted(admit("s", "me", 1201)).succeeded();
  });

  it("失敗でも成功でもない終わり方は数えず、最後の失敗から1時間で数を消す", () => {
    const admit = createLoginThrottle();
    for (let i = 0; i < 20; i++) admitted(admit("s", "a", 0)).cancelled();
    const { now } = failTimes(admit, "s", "a", 12);
    expect(admit("s", "a", now + 1).admitted).toBe(false);
    expect(admitted(admit("s", "a", now + 3_600_000)).failed()).toBe(0);
  });
});

describe("数える単位", () => {
  it.each([
    ["203.0.113.5", "203.0.113.5"],
    ["::ffff:203.0.113.5", "203.0.113.5"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
    ["2001:db8:1:2::9", "2001:db8:1:2"],
    ["2001:db8::9", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
  ])("接続元%sを%sとして数える", (address, expected) => {
    expect(loginSource(address)).toBe(expected);
  });
  it("登録のないユーザーIDも、表記の違いをまとめる", () => {
    expect(unknownAccount("Alice ")).toBe(unknownAccount("alice"));
  });
});
