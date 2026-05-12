export const DUNNING_SCHEDULE = {
  DAY_3: { type: 'day3', delay: 3 },
  DAY_7: { type: 'day7', delay: 7 },
  DAY_12: { type: 'day12', delay: 12 },
} as const;

export type DunningEmailType = (typeof DUNNING_SCHEDULE)[keyof typeof DUNNING_SCHEDULE]['type'];
