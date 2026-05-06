import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().catch(1),
  pageSize: z.coerce
    .number()
    .int()
    .positive()
    .transform((v) => Math.min(v, 100))
    .catch(20),
});

export const limitOffsetSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .positive()
    .transform((v) => Math.min(v, 100))
    .catch(50),
  offset: z.coerce.number().int().min(0).catch(0),
});

export type PaginationInput = z.infer<typeof paginationSchema>;
export type LimitOffsetInput = z.infer<typeof limitOffsetSchema>;
