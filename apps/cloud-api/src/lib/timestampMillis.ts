import { and, gte, lt, type SQL } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";

/**
 * QA-056 — optimistic-lock compare of a TIMESTAMPTZ column against a value
 * read back into JavaScript. Postgres keeps microseconds (DEFAULT NOW()), a JS
 * Date only milliseconds (node-postgres truncates), so `col = $date` never
 * matches a row written by the database clock. The stored value lies in
 * [date, date + 1 ms).
 */
export function millisecondWindow(date: Date): { from: Date; to: Date } {
  const ms = date.getTime();
  return { from: new Date(ms), to: new Date(ms + 1) };
}

export function sameMillisecond(column: AnyColumn, date: Date): SQL {
  const { from, to } = millisecondWindow(date);
  return and(gte(column, from), lt(column, to)) as SQL;
}
