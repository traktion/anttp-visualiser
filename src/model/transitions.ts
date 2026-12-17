import { TERMINAL_STAGES, type Command, type VisualStage } from '../data/types';

/** The usual order of a paid write's running stages. */
const RUNNING_ORDER: VisualStage[] = ['BATCHING', 'QUOTING', 'PAYING', 'STORING'];

const WAITING_STAGES: ReadonlySet<VisualStage> = new Set<VisualStage>(['NEEDS_APPROVAL', 'OFFLINE', 'QUEUED', 'BLOCKED']);

export const isWaiting = (s: VisualStage): boolean => WAITING_STAGES.has(s);
export const isTerminal = (s: VisualStage): boolean => TERMINAL_STAGES.has(s);

/**
 * Works out the stages a command probably went through between two polls, so the ant can walk
 * through them rather than jump. Only uses what the command itself shows (its timestamps,
 * progress and batches), and returns the stages in between, not `from` or `to`.
 */
export function inferPath(from: VisualStage, to: VisualStage, cmd: Command): VisualStage[] {
  if (from === to) return [];
  const path: VisualStage[] = [];
  const ran = cmd.running_at !== null;
  const paid = cmd.batch_ids.length > 0 || cmd.progress !== null;

  // Held or restored writes join their queue before anything else.
  if ((from === 'NEEDS_APPROVAL' || from === 'OFFLINE') && to !== 'QUEUED' && to !== 'BLOCKED' && ran) path.push('QUEUED');

  if (isWaiting(from) && ran) {
    // It started running between polls.
    if (to === 'COMPLETED') path.push(...(paid ? (cmd.batch_ids.length > 0 ? RUNNING_ORDER : RUNNING_ORDER.slice(1)) : ['EXECUTING' as const]));
    else if (RUNNING_ORDER.includes(to)) path.push(...RUNNING_ORDER.slice(cmd.batch_ids.length > 0 ? 0 : 1, RUNNING_ORDER.indexOf(to)));
    return path;
  }

  const a = RUNNING_ORDER.indexOf(from);
  const b = RUNNING_ORDER.indexOf(to);
  if (a >= 0 && b > a + 1) path.push(...RUNNING_ORDER.slice(a + 1, b));
  else if (a >= 0 && to === 'COMPLETED') path.push(...RUNNING_ORDER.slice(a + 1));
  else if ((from === 'CHECKING_PAYMENT' || from === 'RETRYING') && to === 'COMPLETED' && paid) path.push('STORING');
  return path;
}
