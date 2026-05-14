export const drizzleOrmMock = {
  eq: () => 'eq',
  ne: () => 'ne',
  and: (...args: unknown[]) => args,
  or: (...args: unknown[]) => args,
  gte: () => 'gte',
  gt: () => 'gt',
  lt: () => 'lt',
  lte: () => 'lte',
  desc: () => 'desc',
  asc: () => 'asc',
  isNull: () => 'isNull',
  isNotNull: () => 'isNotNull',
  inArray: () => 'inArray',
  sql: Object.assign(
    (s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }),
    { raw: (s: string) => s },
  ),
};
