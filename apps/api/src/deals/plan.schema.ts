import { z } from 'zod';
import { PLAN_MONTHS_MAX, PLAN_STEPS_MAX, PLAN_TOTAL } from '@nova/shared';

/** A real calendar day, 'YYYY-MM-DD', within any plan's reach. */
export const planDay = z
  .string()
  .regex(/^(19[9]\d|20\d\d)-\d\d-\d\d$/, 'Use a date like 2026-12-24')
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'This day does not exist');

export const planSteps = z
  .array(
    z.object({
      percent: z.number().int().min(1).max(PLAN_TOTAL),
      months: z.number().int().min(0).max(PLAN_MONTHS_MAX).nullable(),
      date: planDay.nullable(),
    }),
  )
  .min(1)
  .max(PLAN_STEPS_MAX);

export const planName = z.string().trim().min(2).max(120).transform((v) => v.replace(/\s+/g, ' '));
