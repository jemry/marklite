import type { AnnotationItem } from '../editor/Annotations';
import { computeTextStats } from '../editor/FileFormat';

export type SnapshotReason =
  | 'baseline'
  | 'manual_save'
  | 'milestone'
  | 'before_ai'
  | 'auto_interval'
  | 'before_restore';

export interface VersionSnapshot {
  id: string;
  createdAt: string;
  timestamp: number;
  reason: SnapshotReason;
  label?: string;
  pinned?: boolean;
  content: string;
  annotations: AnnotationItem[];
  wordCount: number;
  deltaWords: number;
}

export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface LineDiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  identical: boolean;
}

export function reasonBadgeLabel(reason: SnapshotReason): string {
  const map: Record<SnapshotReason, string> = {
    baseline: '打开时基线',
    manual_save: '⌘S 主动保存',
    milestone: '📌 手动里程碑',
    before_ai: '✦ AI 改稿前',
    auto_interval: '⏱ 自动快照',
    before_restore: '⏪ 回退前备份'
  };
  return map[reason] || reason;
}

export function formatTimestampLabel(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function appendVersionSnapshot(
  existingNewestFirst: readonly VersionSnapshot[],
  params: {
    reason: SnapshotReason;
    content: string;
    annotations: readonly AnnotationItem[];
    label?: string;
    pinned?: boolean;
    nowMs?: number;
    maxAutoSnapshots?: number;
  }
): { snapshots: VersionSnapshot[]; added: boolean } {
  const now = params.nowMs ?? Date.now();
  const maxAuto = Math.max(3, params.maxAutoSnapshots ?? 30);
  const latest = existingNewestFirst[0];

  if (latest && latest.content === params.content) {
    if (params.reason === 'milestone' || params.label || params.pinned) {
      const upgraded: VersionSnapshot = {
        ...latest,
        reason: params.reason === 'milestone' ? 'milestone' : latest.reason,
        label: params.label?.trim() || latest.label,
        pinned: Boolean(params.pinned || params.reason === 'milestone' || latest.pinned)
      };
      return {
        snapshots: [upgraded, ...existingNewestFirst.slice(1)],
        added: true
      };
    }
    return { snapshots: [...existingNewestFirst], added: false };
  }

  const wordCount = computeTextStats(params.content).nonSpaceChars;
  const prevWords = latest ? latest.wordCount : wordCount;
  const deltaWords = latest ? wordCount - prevWords : 0;

  const nextSnap: VersionSnapshot = {
    id: `ver_${now}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: formatTimestampLabel(now),
    timestamp: now,
    reason: params.reason,
    ...(params.label?.trim() ? { label: params.label.trim() } : {}),
    pinned: Boolean(params.pinned || params.reason === 'milestone'),
    content: params.content,
    annotations: params.annotations.map(a => ({ ...a })),
    wordCount,
    deltaWords
  };

  const merged = [nextSnap, ...existingNewestFirst];

  let autoCount = 0;
  const pruned: VersionSnapshot[] = [];
  for (const snap of merged) {
    if (snap.pinned) {
      pruned.push(snap);
    } else if (autoCount < maxAuto) {
      autoCount++;
      pruned.push(snap);
    }
  }

  return { snapshots: pruned, added: true };
}

export function toggleSnapshotPin(
  snapshots: readonly VersionSnapshot[],
  snapshotId: string
): VersionSnapshot[] {
  return snapshots.map(s => (s.id === snapshotId ? { ...s, pinned: !s.pinned } : s));
}

export function computeLineDiff(oldText: string, newText: string): LineDiffResult {
  if (oldText === newText) {
    const sameLines = oldText.split('\n').map((text, i) => ({
      type: 'same' as const,
      text,
      oldLine: i + 1,
      newLine: i + 1
    }));
    return { lines: sameLines, added: 0, removed: 0, identical: true };
  }

  const oldArr = oldText.split('\n');
  const newArr = newText.split('\n');

  let prefixLen = 0;
  while (
    prefixLen < oldArr.length &&
    prefixLen < newArr.length &&
    oldArr[prefixLen] === newArr[prefixLen]
  ) {
    prefixLen++;
  }

  let oldEnd = oldArr.length - 1;
  let newEnd = newArr.length - 1;
  while (oldEnd >= prefixLen && newEnd >= prefixLen && oldArr[oldEnd] === newArr[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const result: DiffLine[] = [];
  for (let i = 0; i < prefixLen; i++) {
    result.push({ type: 'same', text: oldArr[i], oldLine: i + 1, newLine: i + 1 });
  }

  const midOld = oldArr.slice(prefixLen, oldEnd + 1);
  const midNew = newArr.slice(prefixLen, newEnd + 1);
  let added = 0;
  let removed = 0;

  if (midOld.length * midNew.length <= 160_000) {
    const m = midOld.length;
    const n = midNew.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          type: 'same',
          text: midOld[i],
          oldLine: prefixLen + i + 1,
          newLine: prefixLen + j + 1
        });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({ type: 'del', text: midOld[i], oldLine: prefixLen + i + 1 });
        removed++;
        i++;
      } else {
        result.push({ type: 'add', text: midNew[j], newLine: prefixLen + j + 1 });
        added++;
        j++;
      }
    }
    while (i < m) {
      result.push({ type: 'del', text: midOld[i], oldLine: prefixLen + i + 1 });
      removed++;
      i++;
    }
    while (j < n) {
      result.push({ type: 'add', text: midNew[j], newLine: prefixLen + j + 1 });
      added++;
      j++;
    }
  } else {
    for (let i = 0; i < midOld.length; i++) {
      result.push({ type: 'del', text: midOld[i], oldLine: prefixLen + i + 1 });
      removed++;
    }
    for (let j = 0; j < midNew.length; j++) {
      result.push({ type: 'add', text: midNew[j], newLine: prefixLen + j + 1 });
      added++;
    }
  }

  const suffixCount = oldArr.length - 1 - oldEnd;
  for (let k = 1; k <= suffixCount; k++) {
    result.push({
      type: 'same',
      text: oldArr[oldEnd + k],
      oldLine: oldEnd + k + 1,
      newLine: newEnd + k + 1
    });
  }

  return { lines: result, added, removed, identical: added === 0 && removed === 0 };
}
