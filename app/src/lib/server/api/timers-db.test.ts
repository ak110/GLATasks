import { afterAll, afterEach, expect, it, vi } from "vitest";
import { timers } from "../operations/timers.ts";
import {
  createFixtureUser,
  cleanupFixtures,
  describeDb,
} from "../db-test-helpers.ts";
import {
  createTimer,
  listTimers,
  reorderTimers,
  startTimer,
  pauseTimer,
  resetTimer,
  adjustTimer,
  stopTimer,
  setTimerTime,
  updateTimer,
} from "./timers.ts";

describeDb("タイマーAPIの状態遷移", () => {
  const userIds: number[] = [];
  afterEach(() => vi.useRealTimers());
  afterAll(async () => cleanupFixtures(userIds));

  const tabId = "00112233-4455-4677-8899-aabbccddeeff";
  const otherTab = "11112233-4455-4677-8899-aabbccddeeff";

  it.each([true, false])(
    "初回取得が満了でも開始したタブを区別する（一時: %s）",
    async (ephemeral) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const now = Date.parse("2026-01-01T00:00:00.321Z");
      vi.setSystemTime(now);
      const userId = await createFixtureUser();
      userIds.push(userId);
      const ctx = { userId, tabId };
      await timers.create(ephemeral ? ctx : { userId }, {
        name: "1秒",
        mode: "countdown",
        baseSeconds: 1,
        adjustMinutes: 1,
        ringSeconds: 1,
        ephemeral,
      });
      if (!ephemeral) {
        const [initial] = (await timers.list(ctx)).timers;
        await timers.start(ctx, { timerId: initial.id });
      }
      vi.setSystemTime(now + 2000);
      const [expired] = (await timers.list({ userId, tabId: otherTab })).timers;
      expect(expired).toMatchObject({
        startedHere: false,
        expired: true,
        startedAt: null,
      });
      expect((await timers.list(ctx)).timers).toEqual([
        { ...expired, startedHere: true },
      ]);
      await timers.reset(ctx, { timerId: expired.id });
      expect((await timers.list(ctx)).timers[0].expired).toBe(false);
    },
  );

  it.each([true, false])(
    "秒の途中に開始しても設定時間の1ms前は実行中（一時: %s）",
    async (ephemeral) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const start = Date.parse("2026-01-01T00:00:00.789Z");
      vi.setSystemTime(start);
      const userId = await createFixtureUser();
      userIds.push(userId);
      await createTimer({
        userId,
        name: "2秒",
        mode: "countdown",
        baseSeconds: 2,
        adjustMinutes: 1,
        ringSeconds: 1,
        ephemeral,
      });
      const read = async () => (await listTimers(userId)).timers[0];
      if (!ephemeral) await startTimer(userId, (await read()).id);
      vi.setSystemTime(start + 1999);
      expect(await read()).toMatchObject({
        running: true,
        startedAt: new Date(start).toISOString(),
      });
      vi.setSystemTime(start + 2000);
      expect((await read()).expired).toBe(true);
    },
  );

  it("同じ秒に再開始したら前のタブの満了要求を退ける", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00.123Z"));
    const userId = await createFixtureUser();
    userIds.push(userId);
    const ctx = { userId, tabId };
    await timers.create(ctx, {
      name: "再開",
      mode: "countdown",
      baseSeconds: 60,
      adjustMinutes: 1,
      ringSeconds: 1,
      ephemeral: true,
    });
    const [first] = (await timers.list(ctx)).timers;
    const timerId = first.id;
    await timers.reset(ctx, { timerId });
    await timers.start({ userId, tabId: otherTab }, { timerId });
    await timers.start(ctx, { timerId });
    await timers.stop(ctx, {
      timerId,
      startedAt: first.startedAt,
      runNumber: first.runNumber,
    });
    const [second] = (await timers.list(ctx)).timers;
    expect(second).toMatchObject({
      running: true,
      startedAt: first.startedAt,
      startedHere: false,
    });
    expect(second.runNumber).not.toBe(first.runNumber);
    await timers.stop(ctx, { timerId, runNumber: second.runNumber });
    expect((await timers.list(ctx)).timers[0].expired).toBe(true);
  });

  it("翌日に延長したアラームは改名と鳴動時間の変更後も翌日11時に満了する", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T10:00:00+09:00"));
    const userId = await createFixtureUser();
    userIds.push(userId);
    const ctx = { userId, tabId };
    await timers.create(ctx, {
      name: "翌朝",
      mode: "alarm",
      targetMinutes: 540,
      tzOffsetMinutes: 540,
      baseSeconds: 0,
      adjustMinutes: 120,
      ringSeconds: 1,
      ephemeral: false,
    });
    const read = async () => (await timers.list(ctx)).timers[0];
    const { id } = await read();
    await adjustTimer(userId, id, 120);
    vi.setSystemTime(new Date("2026-01-01T10:15:00+09:00"));
    await updateTimer(userId, id, {
      name: "変更後",
      mode: "alarm",
      targetMinutes: 660,
      tzOffsetMinutes: 540,
      ringSeconds: 2,
    });
    vi.setSystemTime(new Date("2026-01-01T11:01:00+09:00"));
    expect(await read()).toMatchObject({
      running: true,
      name: "変更後",
      ringSeconds: 2,
    });
    vi.setSystemTime(new Date("2026-01-02T10:59:59+09:00"));
    expect((await read()).running).toBe(true);
    vi.setSystemTime(new Date("2026-01-02T11:00:00+09:00"));
    expect(await read()).toMatchObject({ expired: true, startedHere: true });
  });

  it.each([
    {
      targetMinutes: 600,
      settings: { mode: "alarm" as const, tzOffsetMinutes: 540 },
    },
    {
      targetMinutes: 630,
      settings: { mode: "alarm" as const, tzOffsetMinutes: 540 },
    },
    { targetMinutes: 630, settings: { tzOffsetMinutes: 540 } },
    { targetMinutes: 630, settings: {} },
  ])(
    "動作中に名前と目標時刻を保存するとその時刻に満了する: %o",
    async ({ targetMinutes, settings }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const midnight = Date.parse("2026-01-01T00:00:00Z");
      vi.setSystemTime(midnight);
      const userId = await createFixtureUser();
      userIds.push(userId);
      await createTimer({
        userId,
        name: "アラーム",
        mode: "alarm",
        targetMinutes: 600,
        tzOffsetMinutes: 540,
        baseSeconds: 0,
        adjustMinutes: 1,
        ringSeconds: 1,
        ephemeral: false,
      });
      const read = async () => (await listTimers(userId)).timers[0];
      const { id } = await read();
      vi.setSystemTime(midnight + 30 * 60_000 + 789);
      await updateTimer(userId, id, {
        name: "変更後",
        targetMinutes,
        ...settings,
      });
      expect(await read()).toMatchObject({
        name: "変更後",
        running: true,
        remainingSeconds: (targetMinutes - 570) * 60,
        startedAt: "2026-01-01T00:30:00.000Z",
      });
      const target = midnight + (targetMinutes - 540) * 60_000;
      vi.setSystemTime(target - 1000);
      expect((await read()).running).toBe(true);
      vi.setSystemTime(target);
      expect((await read()).expired).toBe(true);
    },
  );

  it("IDと逆順の表示を保ち、一覧と並べ替えが他の所有者のタイマーへ触れない", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const create = (owner: number, name: string) =>
      createTimer({
        userId: owner,
        name,
        mode: "countdown",
        baseSeconds: 60,
        adjustMinutes: 1,
        ephemeral: false,
        ringSeconds: 1,
      });
    await create(userId, "先に作成");
    await create(otherUserId, "対象外");
    await create(userId, "後で作成");
    const [first, second] = (await listTimers(userId)).timers;
    const [foreign] = (await listTimers(otherUserId)).timers;
    await expect(
      reorderTimers(userId, [second.id, foreign.id]),
    ).rejects.toThrow("invalid_timer_ids");
    const [observed] = await Promise.all([
      listTimers(userId),
      reorderTimers(userId, [second.id, first.id]),
    ]);
    expect([
      [first.id, second.id],
      [second.id, first.id],
    ]).toContainEqual(observed.timers.map(({ id }) => id));
    expect((await listTimers(userId)).timers.map(({ id }) => id)).toEqual([
      second.id,
      first.id,
    ]);
    expect((await listTimers(otherUserId)).timers).toEqual([foreign]);
  });

  it("停止・実行・満了を経て再開した実行を古い停止要求から保護する", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createTimer({
      userId,
      name: "遷移試験",
      mode: "countdown",
      baseSeconds: 120,
      adjustMinutes: 1,
      ringSeconds: 1,
      ephemeral: false,
    });
    const initial = (await listTimers(userId)).timers[0];
    await startTimer(userId, initial.id);
    const first = (await listTimers(userId)).timers[0];
    expect(first.running).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    await pauseTimer(userId, initial.id);
    expect((await listTimers(userId)).timers[0]).toMatchObject({
      running: false,
      expired: false,
      remainingSeconds: 90,
      startedAt: null,
    });
    await resetTimer(userId, initial.id);
    await startTimer(userId, initial.id);
    const second = (await listTimers(userId)).timers[0];
    expect(second.startedAt).not.toBe(first.startedAt);
    await stopTimer(userId, initial.id, first.startedAt);
    expect((await listTimers(userId)).timers[0]).toMatchObject({
      running: true,
      expired: false,
      startedAt: second.startedAt,
    });
    await expect(
      updateTimer(userId, initial.id, {
        mode: "alarm",
        targetMinutes: 60,
        tzOffsetMinutes: 0,
      }),
    ).rejects.toThrow("timer_is_running");
    await expect(setTimerTime(userId, initial.id, 60)).rejects.toThrow(
      "timer_is_running",
    );
    await adjustTimer(userId, initial.id, 1);
    expect((await listTimers(userId)).timers[0].remainingSeconds).toBe(180);
    vi.setSystemTime(new Date("2026-01-01T00:03:30Z"));
    expect((await listTimers(userId)).timers[0]).toMatchObject({
      running: false,
      expired: true,
      remainingSeconds: 0,
      startedAt: null,
    });
    await setTimerTime(userId, initial.id, 60);
    expect((await listTimers(userId)).timers[0]).toMatchObject({
      running: false,
      expired: false,
      remainingSeconds: 60,
    });
  });
});
