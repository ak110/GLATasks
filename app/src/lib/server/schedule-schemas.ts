import { z } from "zod";
import { TagsSchema } from "#lib/schemas.ts";
import { parseScheduleRule } from "./schedule-rule";

const RruleStringSchema = z
  .string()
  .refine((value) => parseScheduleRule(value) !== undefined, {
    message:
      "繰り返しは日・週・月・年ごとのどれかとし、開始日は1971年から2037年までにしてください",
  });

export const CreateScheduleSchema = z.object({
  listId: z.number().int().positive(),
  title: z.string().min(1, "タイトルは必須です").max(255),
  tags: TagsSchema.optional(),
  rrule: RruleStringSchema,
});

export const UpdateScheduleSchema = z
  .object({
    scheduleId: z.number().int().positive(),
    title: z.string().min(1, "タイトルは必須です").max(255).optional(),
    tags: TagsSchema.optional(),
    rrule: RruleStringSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.tags !== undefined ||
      data.rrule !== undefined ||
      data.enabled !== undefined,
    {
      message:
        "更新する項目が指定されていません。title・tags・rrule・enabledのいずれかを指定してください",
    },
  );

export const DeleteScheduleSchema = z.object({
  scheduleId: z.number().int().positive(),
});

export const ListSchedulesSchema = z.object({
  listId: z.number().int().positive(),
});
