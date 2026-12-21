import {
  STAGES,
  TERMINAL_STAGES,
  type Command,
  type CommandError,
  type KnownStage,
  type Page,
  type Payload,
  type Progress,
  type Queue,
  type QueueRef,
  type VisualStage,
} from './types';

/**
 * Tolerant parsing of API responses. Values are untrusted: they come from AntTP, but may include
 * text from other apps (e.g. error messages and addresses). Nothing here is ever rendered as HTML.
 */

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (v: unknown, max = 4096): string | null => {
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + '…' : v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
};

const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

const idList = (v: unknown, max = 1000): string[] =>
  Array.isArray(v) ? v.slice(0, max).map((x) => str(x, 200)).filter((x): x is string => x !== null) : [];

const upper = (v: unknown): string | null => {
  const s = str(v, 64);
  return s === null || s === '' ? null : s.toUpperCase();
};

function queueRef(v: unknown): QueueRef | null {
  if (!isObject(v)) return null;
  const type = upper(v.type) ?? 'UNKNOWN';
  const lane = num(v.lane) ?? 0;
  return { type, lane };
}

function error(v: unknown): CommandError | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return { kind: 'UNKNOWN', message: str(v) ?? '', at: null };
  if (!isObject(v)) return null;
  return { kind: upper(v.kind) ?? 'UNKNOWN', message: str(v.message) ?? '', at: num(v.at) };
}

function payload(v: unknown): Payload | null {
  if (!isObject(v)) return null;
  return {
    address: str(v.address, 256),
    target: str(v.target, 256),
    size: num(v.size),
    chunks: num(v.chunks),
  };
}

function progress(v: unknown): Progress | null {
  if (!isObject(v)) return null;
  const stored = num(v.stored);
  const total = num(v.total);
  if (stored === null || total === null || total <= 0) return null;
  return { stored: Math.max(0, Math.min(stored, total)), total };
}

/** Parses one command, or returns null if it has no usable id. */
export function normaliseCommand(raw: unknown): Command | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  if (id === null || id === '') return null;
  const batchIds = idList(raw.batch_ids);
  // Accept the singular form from the original #298 draft too.
  const single = str(raw.batch_id, 200);
  if (batchIds.length === 0 && single) batchIds.push(single);
  return {
    id,
    name: str(raw.name, 200) ?? 'UnknownCommand',
    state: upper(raw.state) ?? 'UNKNOWN',
    stage: upper(raw.stage),
    waiting_at: num(raw.waiting_at),
    running_at: num(raw.running_at),
    terminated_at: num(raw.terminated_at),
    updated_at: num(raw.updated_at),
    queue: queueRef(raw.queue),
    blocked_by: idList(raw.blocked_by),
    attempt: num(raw.attempt),
    max_attempts: num(raw.max_attempts),
    next_attempt_at: num(raw.next_attempt_at),
    error: error(raw.error),
    restored: raw.restored === true,
    payload: payload(raw.payload),
    progress: progress(raw.progress),
    batch_ids: batchIds,
  };
}

export function normaliseQueue(raw: unknown): Queue | null {
  if (!isObject(raw)) return null;
  return {
    type: upper(raw.type) ?? 'UNKNOWN',
    lane: num(raw.lane) ?? 0,
    capacity: num(raw.capacity),
    waiting: num(raw.waiting),
    current: currentIds(raw.current ?? raw.commands),
  };
}

/** `current` is a list of commands (`{id, name, stage, blocked_by}`); plain IDs are accepted too. */
function currentIds(v: unknown, max = 1000): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, max)
    .map((x) => str(isObject(x) ? x.id : x, 200))
    .filter((x): x is string => x !== null && x !== '');
}

/** Parses a `{items, total, limit, offset}` page. A plain array is accepted as one full page. */
export function normalisePage<T>(raw: unknown, item: (v: unknown) => T | null): Page<T> {
  const list = Array.isArray(raw) ? raw : isObject(raw) && Array.isArray(raw.items) ? raw.items : [];
  const items = list.map(item).filter((x): x is T => x !== null);
  const obj = isObject(raw) ? raw : {};
  return {
    items,
    received: list.length,
    total: num(obj.total) ?? items.length,
    limit: num(obj.limit) ?? list.length,
    offset: num(obj.offset) ?? 0,
  };
}

const KNOWN_STAGES: ReadonlySet<string> = new Set(STAGES);

/** Works out what to draw for a command, from its stage, or its state where the stage is missing or unknown. */
export function visualStage(cmd: Pick<Command, 'state' | 'stage'>): VisualStage {
  const stage = cmd.stage;
  if (stage !== null && KNOWN_STAGES.has(stage)) {
    // Trust the stage, unless it contradicts a terminal state.
    if (cmd.state === 'COMPLETED') return 'COMPLETED';
    if (cmd.state === 'FAILED') return 'FAILED';
    if (cmd.state === 'ABORTED' && !TERMINAL_STAGES.has(stage as KnownStage)) return 'ABORTED';
    return stage as KnownStage;
  }
  switch (cmd.state) {
    case 'WAITING':
      return 'QUEUED';
    case 'RUNNING':
      return 'EXECUTING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'FAILED':
      return 'FAILED';
    case 'ABORTED':
      return 'ABORTED';
    default:
      return 'UNKNOWN';
  }
}
