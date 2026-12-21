import type { VisualStage } from '../data/types';
import type { Store } from '../model/store';
import { isTerminal } from '../model/transitions';
import { ERROR_BADGES, KNOWN_STYLES, STAGE_STYLES, styleFor } from '../scene/palette';
import { h, shapeIcon } from './dom';

const LEGEND_STAGES: VisualStage[] = ['NEEDS_APPROVAL', 'OFFLINE', 'BLOCKED', 'CHECKING_PAYMENT', 'RETRYING', 'FAILED', 'UNKNOWN'];

/** The legend: a colour and item shape per command type, and the badges for stages and errors. */
export class Legend {
  private readonly extra = new Set<string>();
  private readonly typesList: HTMLElement;

  constructor(root: HTMLElement) {
    // Open on big screens; on smaller ones it would cover the bridges.
    const roomy = window.innerWidth >= 1500 && window.innerHeight >= 950;
    const details = h('details', { className: 'legend', attrs: roomy ? { open: '' } : {} }, [h('summary', { text: 'Legend' })]);
    this.typesList = h('ul', { className: 'legend-list' });
    details.append(h('h3', { text: 'Command types' }), this.typesList);
    for (const [name] of KNOWN_STYLES) this.typesList.append(this.typeRow(name));

    const stages = h('ul', { className: 'legend-list' });
    for (const s of LEGEND_STAGES) {
      const st = STAGE_STYLES[s];
      stages.append(h('li', { title: st.description }, [h('span', { className: `badge static ${st.tone ?? ''}`, text: s === 'OFFLINE' ? 'z z' : st.badge ?? '' }), h('span', { text: st.label })]));
    }
    stages.append(h('li', { title: 'A dashed red line joins a blocked ant to the ant it waits for' }, [h('span', { className: 'line-key' }), h('span', { text: 'Waiting for' })]));
    details.append(h('h3', { text: 'Held up' }), stages);

    const errors = h('ul', { className: 'legend-list' });
    for (const [kind, e] of Object.entries(ERROR_BADGES))
      errors.append(h('li', { title: e.description }, [h('span', { className: `badge static ${kind === 'UNRESOLVED' ? 'warn' : 'bad'}`, text: e.badge }), h('span', { text: `${e.label} (${kind.toLowerCase()})` })]));
    details.append(h('h3', { text: 'Failed, on their backs' }), errors);
    root.append(details);
  }

  /** Adds command types this page doesn't know, as they are seen. */
  update(store: Store): void {
    for (const e of store.entries.values()) {
      const name = e.cmd.name;
      if (this.extra.has(name) || KNOWN_STYLES.some(([n]) => n === name)) continue;
      this.extra.add(name);
      this.typesList.append(this.typeRow(name));
    }
  }

  private typeRow(name: string): HTMLElement {
    const s = styleFor(name);
    return h('li', { title: name }, [h('span', { className: 'swatch', attrs: { style: `background:${s.color}` } }), shapeIcon(s.item, s.color), h('span', { text: s.label })]);
  }
}

/** Counts of commands by what they are doing, so blockages show at a glance. */
export class Stats {
  constructor(private readonly root: HTMLElement) {}

  update(store: Store): void {
    const counts = new Map<string, number>();
    let active = 0;
    for (const e of store.entries.values()) {
      if (isTerminal(e.stage) && e.stage !== 'FAILED') continue;
      if (!isTerminal(e.stage)) active++;
      const key = statGroup(e.stage);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const items: [string, string, string][] = [
      ['Active', String(active), ''],
      ['Queued', String(counts.get('queued') ?? 0), ''],
      ['Running', String(counts.get('running') ?? 0), ''],
      ['Blocked', String(counts.get('blocked') ?? 0), 'warn'],
      ['Retrying', String(counts.get('retrying') ?? 0), 'warn'],
      ['Checking payment', String(counts.get('checking') ?? 0), 'warn'],
      ['Needs approval', String(counts.get('approval') ?? 0), 'info'],
      ['Failed', String(counts.get('failed') ?? 0), 'bad'],
    ];
    this.root.replaceChildren(
      ...items.map(([label, n, tone]) =>
        h('div', { className: `stat ${n !== '0' ? tone : ''}`, attrs: { 'data-stat': label.toLowerCase().replace(/\s+/g, '-') } }, [h('span', { className: 'stat-n', text: n }), h('span', { className: 'stat-label', text: label })]),
      ),
    );
  }
}

function statGroup(stage: VisualStage): string {
  switch (stage) {
    case 'QUEUED':
    case 'OFFLINE':
      return 'queued';
    case 'BLOCKED':
      return 'blocked';
    case 'RETRYING':
      return 'retrying';
    case 'CHECKING_PAYMENT':
      return 'checking';
    case 'NEEDS_APPROVAL':
      return 'approval';
    case 'FAILED':
      return 'failed';
    default:
      return isTerminal(stage) ? 'done' : 'running';
  }
}

