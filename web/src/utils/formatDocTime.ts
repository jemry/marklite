// Document header timestamps: short local-time labels plus a full form for the hover tooltip.

export interface DocTimes {
  createdAt?: number | null;
  modifiedAt?: number | null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function isUsable(ms: number | null | undefined): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** `今天 09:05` / `昨天 23:59` / `05-04 20:28` (this year) / `2020-05-04` (other years), in local time. */
export function formatDocTimeShort(ms: number, now: Date): string {
  const d = new Date(ms);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const today = startOfDay(now);
  const day = startOfDay(d);
  if (day === today) return `今天 ${hm}`;
  // Calendar yesterday (DST-safe: compare day starts, not a fixed 24h offset)
  const yesterday = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (day === yesterday) return `昨天 ${hm}`;
  const md = `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  if (d.getFullYear() === now.getFullYear()) return `${md} ${hm}`;
  return `${d.getFullYear()}-${md}`;
}

/** `2020-05-04 20:28:31`, local time. */
export function formatDocTimeFull(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Header label and tooltip; null when neither time is available (draft, browser fallback, unreadable file). */
export function describeDocTimes(times: DocTimes, now: Date): { text: string; title: string } | null {
  const text: string[] = [];
  const title: string[] = [];
  if (isUsable(times.createdAt)) {
    text.push(`创建 ${formatDocTimeShort(times.createdAt, now)}`);
    title.push(`创建时间：${formatDocTimeFull(times.createdAt)}`);
  }
  if (isUsable(times.modifiedAt)) {
    text.push(`修改 ${formatDocTimeShort(times.modifiedAt, now)}`);
    title.push(`修改时间：${formatDocTimeFull(times.modifiedAt)}`);
  }
  return text.length ? { text: text.join(' · '), title: title.join('\n') } : null;
}
