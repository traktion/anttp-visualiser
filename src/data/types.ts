/**
 * Command and queue shapes from the AntTP commands API (traktion/AntTP#312, #313, #314).
 *
 * Everything here is the *normalised* form. Raw API responses are parsed by `normalise.ts`,
 * which copes with missing fields and unknown values, as a published page may be opened on a
 * newer (or older) AntTP than it was built against.
 */

export const STATES = ['WAITING', 'RUNNING', 'COMPLETED', 'ABORTED', 'FAILED'] as const;
export type KnownState = (typeof STATES)[number];

export const STAGES = [
  'NEEDS_APPROVAL',
  'OFFLINE',
  'QUEUED',
  'BLOCKED',
  'EXECUTING',
  'BATCHING',
  'QUOTING',
  'PAYING',
  'STORING',
  'CHECKING_PAYMENT',
  'RETRYING',
  'DUPLICATE',
  'CANCELLED',
] as const;
export type KnownStage = (typeof STAGES)[number];

export const QUEUE_TYPES = ['BULK', 'KEYED', 'UNORDERED'] as const;
export const ERROR_KINDS = ['RECOVERABLE', 'UNRECOVERABLE', 'UNRESOLVED'] as const;

export interface QueueRef {
  /** `BULK`, `KEYED`, `UNORDERED`, or anything a newer AntTP adds. */
  type: string;
  lane: number;
}

export interface CommandError {
  /** `RECOVERABLE`, `UNRECOVERABLE`, `UNRESOLVED`, or unknown. */
  kind: string;
  message: string;
  at: number | null;
}

export interface Payload {
  address: string | null;
  target: string | null;
  size: number | null;
  chunks: number | null;
}

export interface Progress {
  stored: number;
  total: number;
}

export interface Command {
  /** IDs are strings: a u128 doesn't fit in a JavaScript number. */
  id: string;
  name: string;
  /** Raw state, which may be one AntTP added after this page was published. */
  state: string;
  /** Raw stage, or null where the API has none (e.g. COMPLETED, or before #313). */
  stage: string | null;
  waiting_at: number | null;
  running_at: number | null;
  terminated_at: number | null;
  updated_at: number | null;
  queue: QueueRef | null;
  blocked_by: string[];
  attempt: number | null;
  max_attempts: number | null;
  next_attempt_at: number | null;
  error: CommandError | null;
  restored: boolean;
  payload: Payload | null;
  progress: Progress | null;
  batch_ids: string[];
}

export interface Queue {
  type: string;
  lane: number;
  capacity: number | null;
  waiting: number | null;
  /** IDs of the commands currently in the queue. */
  current: string[];
}

export interface Page<T> {
  items: T[];
  /** Entries the API sent, including any dropped as invalid. Use this, not `items`, to page. */
  received: number;
  total: number;
  limit: number;
  offset: number;
}

/** Query parameters for `GET /commands`, as in traktion/AntTP#314. */
export interface CommandQuery {
  limit?: number;
  offset?: number;
  order?: 'asc' | 'desc';
  state?: string[];
  stage?: string[];
  queue?: string[];
  name?: string[];
  address?: string;
  batch_id?: string;
  from?: number;
  to?: number;
  updated_since?: number;
}

/**
 * What the page draws. This is the API stage where there is one, and otherwise something worked
 * out from the state, so that the scene has a single thing to switch on.
 */
export type VisualStage =
  | KnownStage
  | 'COMPLETED'
  | 'FAILED'
  /** ABORTED with a stage this page doesn't know. */
  | 'ABORTED'
  | 'UNKNOWN';

export const TERMINAL_STAGES: ReadonlySet<VisualStage> = new Set<VisualStage>([
  'COMPLETED',
  'FAILED',
  'ABORTED',
  'DUPLICATE',
  'CANCELLED',
]);
