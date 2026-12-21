import './styles.css';
import { DemoSource } from './data/demo/demoSource';
import { LiveSource } from './data/live/liveSource';
import { SCENARIOS } from './data/demo/scenarios';
import { visualStage } from './data/normalise';
import type { CommandSource } from './data/source';
import { Poller } from './model/poller';
import { Store } from './model/store';
import { styleFor } from './scene/palette';
import { View } from './scene/view';
import { ConnectionPanel } from './ui/connection';
import { DetailsPanel } from './ui/details';
import { h } from './ui/dom';
import { Legend, Stats } from './ui/legend';
import { readParams, SPEEDS, writeParams, type Params } from './ui/params';

const POLL_MS = 1000;
/** Longest wait between live polls while AntTP can't be read. */
const MAX_BACKOFF_MS = 15_000;

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
};

const params: Params = readParams();
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const store = new Store();
const view = new View($('#scene'));
/** The demo, when in demo mode. Live mode has no controls for time. */
let demo: DemoSource | null = null;
let source: CommandSource = makeSource();
let poller = new Poller(source, store);
let selected: string | null = null;
let sinceLastPoll = 0;
let ready = false;
/** Polls that have failed in a row, for backoff. */
let failures = 0;
let lastOk: number | null = null;
/** "Try again" was pressed, so poll again straight after any poll already under way. */
let retryWanted = false;

function makeSource(): CommandSource {
  if (params.demo) return (demo = makeDemo());
  demo = null;
  return new LiveSource();
}

function makeDemo(): DemoSource {
  const scenario = SCENARIOS.find((s) => s.id === params.scenario)!;
  return new DemoSource({
    seed: params.seed,
    scenario: scenario.id,
    speed: params.speed,
    paused: params.paused,
    // Run a little first, so the colony isn't empty, but not past a restart.
    warmUp: scenario.id === 'restart' || scenario.id === 'large-upload' ? 1000 : 15000,
  });
}

// ------------------------------------------------------------------ UI

const details = new DetailsPanel($('#details'), store, (): CommandSource => source, {
  select: (id) => select(id, true),
  close: () => select(null),
  follow: (on) => {
    view.followId = on && selected ? selected : null;
    if (on && selected) view.focus(selected);
  },
});
view.onPick = (id) => select(id);
view.onFollowEnded = () => details.setFollowing(false);
const connection = new ConnectionPanel($('#connection'), {
  retry: () => {
    failures = 0;
    retryWanted = true;
    void poll();
  },
  demo: () => setMode(true),
});
const legend = new Legend($('#legend'));
const stats = new Stats($('#stats'));

function select(id: string | null, focus = false): void {
  selected = id;
  if (!id) {
    view.followId = null;
    details.close();
    return;
  }
  // Keep following when another ant is chosen, and say so in the panel.
  const following = view.followId !== null;
  if (following) view.followId = id;
  details.open(id, following);
  if (focus) view.focus(id);
}

function buildControls(): void {
  const scenario = $<HTMLSelectElement>('#scenario');
  for (const s of SCENARIOS) scenario.append(h('option', { text: s.label, title: s.description, attrs: { value: s.id } }));
  scenario.value = params.scenario;
  scenario.onchange = () => {
    params.scenario = scenario.value;
    restart();
  };

  const speed = $<HTMLSelectElement>('#speed');
  for (const s of SPEEDS) speed.append(h('option', { text: `${s}×`, attrs: { value: String(s) } }));
  speed.value = String(params.speed);
  speed.onchange = () => {
    params.speed = Number(speed.value);
    if (demo) demo.speed = params.speed;
    writeParams(params);
  };

  const pause = $<HTMLButtonElement>('#pause');
  const showPause = (): void => {
    pause.textContent = params.paused ? '▶ Play' : '❚❚ Pause';
    pause.setAttribute('aria-pressed', String(params.paused));
  };
  showPause();
  pause.addEventListener('refresh', showPause);
  pause.onclick = () => {
    params.paused = !params.paused;
    if (demo) demo.paused = params.paused;
    showPause();
    showStatus();
    writeParams(params);
  };

  const seed = $<HTMLInputElement>('#seed');
  seed.value = String(params.seed);
  $<HTMLFormElement>('#seed-form').onsubmit = (ev) => {
    ev.preventDefault();
    const n = Number(seed.value);
    params.seed = Number.isFinite(n) && seed.value.trim() !== '' ? n >>> 0 : Math.floor(Math.random() * 1e6);
    seed.value = String(params.seed);
    restart();
  };

  const motion = $<HTMLInputElement>('#motion');
  const applyMotion = (): void => {
    const reduced = params.reducedMotion ?? motionQuery.matches;
    motion.checked = reduced;
    view.reducedMotion = reduced;
    document.body.classList.toggle('reduced-motion', reduced);
  };
  applyMotion();
  motionQuery.addEventListener('change', applyMotion);
  motion.onchange = () => {
    params.reducedMotion = motion.checked;
    applyMotion();
    writeParams(params);
  };

  $<HTMLButtonElement>('#zoom-in').onclick = () => view.zoom(0.7);
  $<HTMLButtonElement>('#zoom-out').onclick = () => view.zoom(1.4);
  $<HTMLButtonElement>('#home').onclick = () => view.home();

  $<HTMLButtonElement>('#mode').onclick = () => setMode(!params.demo);
  showMode();
  showStatus();

  window.addEventListener('keydown', (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    // Typing in a field never triggers shortcuts.
    if (target?.closest('input, select, textarea, [contenteditable]')) return;
    // Space and Enter press a focused button or link, rather than pausing. Other shortcuts still work.
    if ((ev.key === ' ' || ev.key === 'Enter') && target?.closest('button, summary, a[href]')) return;
    if (ev.key === 'Escape') select(null);
    else if (ev.key === ' ') {
      ev.preventDefault();
      pause.click();
    } else if ((ev.key === 'f' || ev.key === 'F') && selected) {
      details.setFollowing(!details.following);
      view.followId = details.following ? selected : null;
    } else if (ev.key === '+' || ev.key === '=') view.zoom(0.7);
    else if (ev.key === '-') view.zoom(1.4);
    else if (ev.key === 'h' || ev.key === 'H') view.home();
  });
}

/** Shows which mode the page is in, and what the controls do in it. */
function showMode(): void {
  const live = !params.demo;
  document.body.classList.toggle('live', live);
  const badge = $('#mode-badge');
  badge.textContent = live ? 'LIVE' : 'DEMO';
  badge.className = live ? 'live-badge' : 'demo-badge';
  badge.title = live ? 'Commands from this AntTP, read from its API' : 'Made-up commands. Nothing here talks to AntTP.';
  const mode = $<HTMLButtonElement>('#mode');
  mode.textContent = live ? 'Show the demo' : 'Live view';
  mode.title = live ? 'Show made-up commands instead' : 'Show the commands from this AntTP';
  $('.clock').title = live ? 'Time on this computer (UTC)' : 'Demo time (UTC)';
  $('#pause').title = live ? 'Stop or start reading from AntTP' : 'Pause or play the demo';
  $('#status').hidden = !live;
  if (!live) connection.hide();
}

function setMode(toDemo: boolean): void {
  params.demo = toDemo;
  // A paused demo shouldn't stop the live view, nor the other way round.
  params.paused = false;
  restart();
}

function showStatus(): void {
  const el = $('#status');
  if (failures > 0) {
    el.textContent = 'Not connected';
    el.className = 'status bad';
  } else {
    el.textContent = params.paused ? 'Paused' : lastOk === null ? 'Connecting…' : `Updated ${new Date(lastOk).toISOString().slice(11, 19)}`;
    el.className = 'status';
  }
}

function restart(): void {
  select(null);
  poller.stop();
  source = makeSource();
  store.clear();
  poller = new Poller(source, store);
  failures = 0;
  lastOk = null;
  sinceLastPoll = 0;
  $('#pause').dispatchEvent(new Event('refresh'));
  showMode();
  showStatus();
  view.director.reset();
  writeParams(params);
  void poll();
}

// ------------------------------------------------------------------ loop

async function poll(): Promise<void> {
  const current = poller;
  const retrying = retryWanted;
  retryWanted = false;
  let result;
  try {
    result = await current.poll();
    // A poll was already under way, and may have started before AntTP was fixed. Try once more.
    if (result === null && retrying && current === poller) {
      retryWanted = true;
      sinceLastPoll = POLL_MS;
      failures = 0;
      return;
    }
  } catch (e) {
    if (current !== poller) return;
    if (retryWanted) {
      // "Try again" was pressed during this poll: don't back off, poll again now.
      failures = 0;
      void poll();
      return;
    }
    failures++;
    connection.show(e, failures);
    showStatus();
    return;
  }
  if (!result || current !== poller) return;
  if (failures > 0 || connection.failure) connection.hide();
  failures = 0;
  lastOk = Date.now();
  showStatus();
  view.director.apply(store, result);
  legend.update(store);
  stats.update(store);
  if (selected) void details.refresh();
  ready = true;
}

function updateClock(): void {
  const t = new Date(source.now());
  $('#clock').textContent = t.toISOString().slice(11, 19);
}

let last = performance.now();
let sinceTick = 0;
function frame(now: number): void {
  // rAF times can be a little earlier than performance.now() at start-up, so never go backwards.
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  demo?.tick(dt * 1000);
  sinceLastPoll += dt * 1000;
  // In live mode, pausing stops polling, and failures back off.
  const wait = failures > 0 ? Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** failures) : POLL_MS;
  if (sinceLastPoll >= wait && !(params.paused && !demo)) {
    sinceLastPoll = 0;
    void poll();
  }
  sinceTick += dt;
  if (sinceTick >= 0.5) {
    sinceTick = 0;
    updateClock();
    details.tick();
  }
  const entry = selected ? store.get(selected) : undefined;
  view.frame(dt, store.entries, source.now(), selected, entry ? styleFor(entry.cmd.name).label : '');
  requestAnimationFrame(frame);
}

buildControls();
writeParams(params);
void poll().then(() => {
  updateClock();
  requestAnimationFrame(frame);
});

// ------------------------------------------------------------------ test hooks

/** Used by the UI tests to drive a repeatable demo run. Demo data only; it can't reach AntTP. */
declare global {
  interface Window {
    __antpatrol?: unknown;
  }
}
window.__antpatrol = {
  get ready() {
    return ready;
  },
  get params() {
    return { ...params };
  },
  now: () => source.now(),
  get mode() {
    return source.kind;
  },
  get connection() {
    return connection.failure;
  },
  /** Runs the demo on by `ms` of virtual time, then polls. In live mode it just polls. */
  advance: async (ms: number) => {
    demo?.sim.advance(ms);
    await poll();
  },
  counts: () => {
    const out: Record<string, number> = {};
    for (const e of store.entries.values()) out[e.stage] = (out[e.stage] ?? 0) + 1;
    return out;
  },
  ants: () => view.swarm.size,
  /** IDs of drawn ants, optionally only those in a stage. */
  antIds: (stage?: string) =>
    [...view.swarm.ants.values()].filter((a) => !a.exit && (!stage || (store.get(a.id) && visualStage(store.get(a.id)!.cmd) === stage))).map((a) => a.id),
  /** Screen position of an ant, for clicking it. */
  screenPos: (id: string) => {
    const ant = view.swarm.get(id);
    if (!ant) return null;
    const v = ant.pos.clone().setY(0.5).project(view.camera);
    const rect = view.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  },
  select: (id: string | null) => select(id, true),
  get selected() {
    return selected;
  },
  get following() {
    return view.followId;
  },
};
