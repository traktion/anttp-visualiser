import { visualStage } from '../data/normalise';
import type { Command, Queue, VisualStage } from '../data/types';
import { inferPath, isTerminal } from './transitions';

export interface HistoryStep {
  stage: VisualStage;
  /** When it was seen (or, where inferred, roughly when it happened). */
  at: number;
  /** Worked out from a missed step between polls, rather than seen. */
  inferred: boolean;
}

export interface Entry {
  cmd: Command;
  stage: VisualStage;
  history: HistoryStep[];
  /** True if the command was already finished when the page first saw it. */
  finishedBeforeSeen: boolean;
}

export interface Transition {
  id: string;
  from: VisualStage | null;
  to: VisualStage;
  /** Stages in between that were missed between polls. */
  path: VisualStage[];
}

export interface MergeResult {
  transitions: Transition[];
  /** Commands that changed in any way, including progress. */
  changed: string[];
}

/** All commands the page knows about, keyed by id. */
export class Store {
  readonly entries = new Map<string, Entry>();
  queues: Queue[] = [];
  /** Finished commands kept for the details panel. Older ones are forgotten. */
  maxFinished = 3000;

  get(id: string): Entry | undefined {
    return this.entries.get(id);
  }

  /** Merges commands from a poll. A command is ignored if it is older than what we have. */
  merge(commands: Command[], now: number): MergeResult {
    const transitions: Transition[] = [];
    const changed: string[] = [];
    for (const cmd of commands) {
      const prev = this.entries.get(cmd.id);
      const stage = visualStage(cmd);
      if (!prev) {
        const at = cmd.updated_at ?? now;
        this.entries.set(cmd.id, {
          cmd,
          stage,
          history: seedHistory(cmd, stage, at),
          finishedBeforeSeen: isTerminal(stage),
        });
        transitions.push({ id: cmd.id, from: null, to: stage, path: [] });
        changed.push(cmd.id);
        continue;
      }
      if (prev.cmd.updated_at !== null && cmd.updated_at !== null && cmd.updated_at < prev.cmd.updated_at) continue;
      if (sameCommand(prev.cmd, cmd)) continue;
      changed.push(cmd.id);
      const from = prev.stage;
      prev.cmd = cmd;
      if (stage !== from) {
        const path = inferPath(from, stage, cmd);
        const at = cmd.updated_at ?? now;
        const lastAt = prev.history[prev.history.length - 1]?.at ?? at;
        path.forEach((s, i) => prev.history.push({ stage: s, at: lastAt + ((at - lastAt) * (i + 1)) / (path.length + 1), inferred: true }));
        prev.history.push({ stage, at, inferred: false });
        if (prev.history.length > 60) prev.history.splice(0, prev.history.length - 60);
        prev.stage = stage;
        transitions.push({ id: cmd.id, from, to: stage, path });
      }
    }
    this.prune();
    return { transitions, changed };
  }

  /** Forgets the oldest finished commands once there are too many. */
  private prune(): void {
    let finished = 0;
    for (const e of this.entries.values()) if (isTerminal(e.stage)) finished++;
    let excess = finished - this.maxFinished;
    if (excess <= 0) return;
    const oldest = [...this.entries.values()]
      .filter((e) => isTerminal(e.stage))
      .sort((a, b) => (a.cmd.terminated_at ?? a.cmd.updated_at ?? 0) - (b.cmd.terminated_at ?? b.cmd.updated_at ?? 0));
    for (const e of oldest) {
      if (excess-- <= 0) break;
      this.entries.delete(e.cmd.id);
    }
  }

  /** The newest `updated_at` seen, to poll from. */
  latestUpdate(): number | null {
    let max: number | null = null;
    for (const e of this.entries.values()) if (e.cmd.updated_at !== null && (max === null || e.cmd.updated_at > max)) max = e.cmd.updated_at;
    return max;
  }

  clear(): void {
    this.entries.clear();
    this.queues = [];
  }
}

/** Builds a first history from a command's timestamps. */
function seedHistory(cmd: Command, stage: VisualStage, at: number): HistoryStep[] {
  const h: HistoryStep[] = [];
  if (cmd.waiting_at !== null && stage !== 'QUEUED' && stage !== 'NEEDS_APPROVAL' && stage !== 'OFFLINE')
    h.push({ stage: 'QUEUED', at: cmd.waiting_at, inferred: true });
  h.push({ stage, at: cmd.terminated_at ?? at, inferred: false });
  return h;
}

function sameCommand(a: Command, b: Command): boolean {
  return (
    a.updated_at === b.updated_at &&
    a.state === b.state &&
    a.stage === b.stage &&
    a.attempt === b.attempt &&
    a.progress?.stored === b.progress?.stored &&
    a.blocked_by.join() === b.blocked_by.join() &&
    a.batch_ids.length === b.batch_ids.length
  );
}
