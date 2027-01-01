import { normaliseCommand, normalisePage, visualStage } from '../data/normalise';
import type { CommandSource } from '../data/source';
import type { Command } from '../data/types';
import type { Store } from '../model/store';
import { ERROR_BADGES, STAGE_STYLES, styleFor } from '../scene/palette';
import { formatAgo, formatBytes, formatTime, h, shapeIcon } from './dom';

export interface DetailsEvents {
  select(id: string): void;
  close(): void;
  follow(on: boolean): void;
}

/**
 * The panel shown when an ant is clicked: payload, times, queue, attempts, dependencies, batches,
 * any error, and the stages it has been seen in.
 */
export class DetailsPanel {
  id: string | null = null;
  following = false;
  private cmd: Command | null = null;
  private missing = false;
  private batch: { id: string; ids: string[]; total: number } | null = null;
  /** The batch last asked for, so a slow answer for another one is ignored. */
  private batchWanted: string | null = null;
  private seq = 0;
  /** Updates the relative times and countdowns in place, without rebuilding the panel. */
  private live: (() => void)[] = [];
  private followButton: HTMLButtonElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly store: Store,
    private readonly source: () => CommandSource,
    private readonly events: DetailsEvents,
  ) {
    root.hidden = true;
  }

  /** Shows a command. `following` says whether the camera is already following it. */
  open(id: string, following = false): void {
    if (this.id !== id) {
      this.batch = null;
      this.batchWanted = null;
      this.following = following;
    }
    this.id = id;
    this.cmd = this.store.get(id)?.cmd ?? null;
    this.missing = false;
    this.root.hidden = false;
    this.render();
    void this.refresh();
  }

  close(): void {
    this.id = null;
    this.cmd = null;
    this.following = false;
    this.root.hidden = true;
  }

  /** Fetches the latest copy of the command (`GET /commands/{id}`). */
  async refresh(): Promise<void> {
    const id = this.id;
    if (!id) return;
    const seq = ++this.seq;
    let raw: unknown;
    try {
      raw = await this.source().getCommand(id);
    } catch {
      // Keep showing what we have. The connection panel says what is wrong.
      return;
    }
    if (seq !== this.seq || id !== this.id) return;
    const cmd = raw === null ? null : normaliseCommand(raw);
    const next = cmd ?? this.store.get(id)?.cmd ?? this.cmd;
    const changed = this.missing !== (cmd === null) || JSON.stringify(next) !== JSON.stringify(this.cmd);
    this.missing = cmd === null;
    this.cmd = next;
    // Only rebuild when something changed, so buttons keep their focus and clicks aren't lost.
    if (changed) this.render();
  }

  /** Updates countdowns and relative times in place, without fetching or rebuilding the panel. */
  tick(): void {
    if (this.id) for (const update of this.live) update();
  }

  /** Shows whether the camera is following this ant. */
  setFollowing(on: boolean): void {
    this.following = on;
    if (this.followButton) this.followButton.textContent = on ? 'Stop following' : 'Follow';
  }

  private async showBatch(batchId: string): Promise<void> {
    this.batchWanted = batchId;
    let raw: unknown;
    try {
      raw = await this.source().listCommands({ batch_id: batchId, limit: 50 });
    } catch {
      return;
    }
    if (batchId !== this.batchWanted) return;
    const page = normalisePage(raw, normaliseCommand);
    this.batch = { id: batchId, ids: page.items.map((c) => c.id), total: page.total };
    this.render();
  }

  private render(): void {
    const id = this.id;
    const c = this.cmd;
    const root = this.root;
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && root.contains(active) ? active.dataset.key : undefined;
    root.replaceChildren();
    this.live = [];
    this.followButton = null;
    if (!id) return;
    /** Text that depends on the time, kept up to date by tick(). */
    const ago = (text: () => string, attrs: { className?: string; title?: string } = {}): HTMLElement => {
      const el = h('span', { ...attrs, text: text() });
      this.live.push(() => {
        el.textContent = text();
      });
      return el;
    };
    const close = h('button', { className: 'icon-button', text: '×', title: 'Close (Esc)', attrs: { 'aria-label': 'Close details', 'data-key': 'close' } });
    close.onclick = () => this.events.close();
    if (!c) {
      root.append(h('div', { className: 'details-head' }, [h('h2', { text: 'Command' }), close]), h('p', { text: 'This command is no longer in AntTP’s history.' }));
      return;
    }
    const style = styleFor(c.name);
    const stage = visualStage(c);
    const stageStyle = STAGE_STYLES[stage];
    const follow = h('button', { className: 'button', text: this.following ? 'Stop following' : 'Follow', title: 'Keep the camera on this ant (F)', attrs: { 'data-key': 'follow' } });
    this.followButton = follow as HTMLButtonElement;
    follow.onclick = () => {
      this.setFollowing(!this.following);
      this.events.follow(this.following);
    };

    const rows: [string, Node | string | null][] = [];
    rows.push(['ID', h('code', { text: c.id })]);
    rows.push(['State', `${c.state}${c.stage ? ` · ${c.stage}` : ''}`]);
    rows.push(['Queue', c.queue ? `${c.queue.type} lane ${c.queue.lane}` : 'Not reported']);
    const time = (label: string, at: number | null): void => {
      if (at === null) return;
      rows.push([label, ago(() => formatAgo(at, this.source().now()), { title: formatTime(at) })]);
    };
    time('Queued', c.waiting_at);
    time('Started', c.running_at);
    time('Finished', c.terminated_at);
    time('Last change', c.updated_at);
    if (c.attempt !== null && (c.attempt > 1 || stage === 'RETRYING')) {
      const attempt = c.attempt;
      const nextAt = c.next_attempt_at;
      const next = (): string => (nextAt !== null ? ` · next try ${formatAgo(nextAt, this.source().now())}` : '');
      rows.push(['Attempt', ago(() => `${attempt} of ${c.max_attempts ?? '?'}${next()}`)]);
    }
    if (c.restored) rows.push(['Restored', 'Yes, resumed from disk after a restart']);
    if (c.payload) {
      if (c.payload.address) rows.push(['Address', h('code', { text: c.payload.address })]);
      if (c.payload.target) rows.push(['Target', h('code', { text: c.payload.target })]);
      if (c.payload.size !== null) rows.push(['Size', `${formatBytes(c.payload.size)} (${c.payload.size.toLocaleString()} bytes)`]);
      if (c.payload.chunks !== null) rows.push(['Chunks', c.payload.chunks.toLocaleString()]);
    }
    if (c.progress) {
      const pct = Math.round((100 * c.progress.stored) / c.progress.total);
      const bar = h('div', { className: 'progress', attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(c.progress.total), 'aria-valuenow': String(c.progress.stored) } }, [
        h('div', { className: 'progress-fill', attrs: { style: `width:${pct}%` } }),
      ]);
      rows.push(['Stored', h('div', {}, [bar, h('span', { text: `${c.progress.stored.toLocaleString()} of ${c.progress.total.toLocaleString()} chunks (${pct}%)` })])]);
    }
    if (c.blocked_by.length) rows.push(['Waiting for', this.idList(c.blocked_by)]);
    if (c.batch_ids.length) {
      const list = h('div', { className: 'chips' });
      for (const b of c.batch_ids.slice(-12)) {
        const chip = h('button', { className: `chip${this.batch?.id === b ? ' active' : ''}`, text: b, title: 'Show the commands paid for in this batch', attrs: { 'data-key': `batch:${b}` } });
        chip.onclick = () => void this.showBatch(b);
        list.append(chip);
      }
      if (c.batch_ids.length > 12) list.append(h('span', { className: 'muted', text: ` and ${c.batch_ids.length - 12} earlier` }));
      rows.push([c.batch_ids.length === 1 ? 'Payment batch' : `Payment batches (${c.batch_ids.length})`, list]);
      if (this.batch) {
        const others = this.batch.ids.filter((x) => x !== c.id);
        rows.push([
          `In ${this.batch.id}`,
          others.length ? this.idList(others, this.batch.total - 1) : 'No other commands',
        ]);
      }
    }

    const dl = h('dl', { className: 'facts' });
    for (const [k, v] of rows) {
      if (v === null) continue;
      dl.append(h('dt', { text: k }), h('dd', {}, [typeof v === 'string' ? document.createTextNode(v) : v]));
    }

    const parts: Node[] = [
      h('div', { className: 'details-head' }, [
        h('div', { className: 'details-title' }, [
          shapeIcon(style.item, style.color),
          h('div', {}, [h('h2', { text: style.label }), h('div', { className: 'muted small', text: c.name })]),
        ]),
        close,
      ]),
      h('div', { className: 'details-stage' }, [
        h('span', { className: `pill ${stageStyle.tone ?? 'ok'}`, text: stageStyle.label }),
        h('span', { className: 'muted small', text: stageStyle.description }),
      ]),
    ];
    if (this.missing) parts.push(h('p', { className: 'note', text: 'AntTP no longer lists this command, so this is the last copy seen.' }));
    if (c.error) {
      const errorAt = c.error.at;
      const kind = ERROR_BADGES[c.error.kind];
      parts.push(
        h('div', { className: `error-box ${c.error.kind === 'UNRESOLVED' ? 'warn' : stage === 'RETRYING' ? 'warn' : 'bad'}` }, [
          h('strong', { text: stage === 'RETRYING' ? 'Recoverable error, trying again' : `${kind?.label ?? c.error.kind} error` }),
          h('div', { className: 'error-message', text: c.error.message || '(no message)' }),
          kind && stage === 'FAILED' ? h('div', { className: 'muted small', text: kind.description }) : null,
          errorAt !== null ? h('div', { className: 'muted small' }, [ago(() => formatAgo(errorAt, this.source().now()), { title: formatTime(errorAt) })]) : null,
        ]),
      );
    }
    if (stage === 'NEEDS_APPROVAL') parts.push(h('p', { className: 'note', text: 'Allow or reject this write in chrome://queue. Apps can’t approve their own writes.' }));
    if (stage === 'FAILED' && c.error?.kind === 'UNRESOLVED')
      parts.push(h('p', { className: 'note', text: 'This write may have been paid for. It is kept on disk; retry it from chrome://queue rather than sending it again.' }));
    parts.push(h('div', { className: 'details-actions' }, [follow]), dl);

    const history = this.store.get(c.id)?.history ?? [];
    if (history.length) {
      const ol = h('ol', { className: 'history' });
      for (const step of history) {
        ol.append(
          h('li', { className: step.inferred ? 'inferred' : '' }, [
            h('span', { text: STAGE_STYLES[step.stage].label }),
            ago(() => `${formatAgo(step.at, this.source().now())}${step.inferred ? ' · missed between polls' : ''}`, { className: 'muted small', title: formatTime(step.at) }),
          ]),
        );
      }
      parts.push(h('h3', { text: 'Trail so far' }), ol);
    }
    root.append(...parts);
    if (focusKey) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }

  private idList(ids: string[], total = ids.length): HTMLElement {
    const list = h('div', { className: 'chips' });
    for (const other of ids.slice(0, 20)) {
      const e = this.store.get(other);
      const b = h('button', { className: 'chip', text: e ? `${styleFor(e.cmd.name).label} …${other.slice(-6)}` : `…${other.slice(-8)}`, title: other, attrs: { 'data-key': `id:${other}` } });
      b.onclick = () => this.events.select(other);
      list.append(b);
    }
    if (total > 20) list.append(h('span', { className: 'muted', text: ` and ${total - 20} more` }));
    return list;
  }
}
