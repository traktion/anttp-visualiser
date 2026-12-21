import { seedFrom } from '../data/demo/rng';
import { DEFAULT_SCENARIO, SCENARIOS } from '../data/demo/scenarios';

export interface Params {
  demo: boolean;
  scenario: string;
  seed: number;
  speed: number;
  paused: boolean;
  /** `true`/`false` overrides the browser's reduced motion setting. */
  reducedMotion: boolean | null;
}

export const SPEEDS = [0.25, 0.5, 1, 2, 5, 10];

/** Reads settings from the hash, e.g. `#demo&scenario=retries&seed=42&speed=2&paused`. */
export function readParams(hash: string = location.hash): Params {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const scenario = p.get('scenario');
  const speed = Number(p.get('speed'));
  const motion = p.get('motion');
  return {
    demo: p.has('demo'),
    scenario: SCENARIOS.some((s) => s.id === scenario) ? scenario! : DEFAULT_SCENARIO,
    seed: p.has('seed') ? seedFrom(p.get('seed')!) : Math.floor(Math.random() * 1e6),
    speed: SPEEDS.includes(speed) ? speed : 1,
    paused: p.has('paused'),
    reducedMotion: motion === 'reduced' ? true : motion === 'full' ? false : null,
  };
}

export function writeParams(p: Params): void {
  // Live mode only keeps the settings that apply to it.
  const parts = p.demo ? ['demo', `scenario=${encodeURIComponent(p.scenario)}`, `seed=${p.seed}`] : [];
  if (p.demo && p.speed !== 1) parts.push(`speed=${p.speed}`);
  if (p.paused) parts.push('paused');
  if (p.reducedMotion !== null) parts.push(`motion=${p.reducedMotion ? 'reduced' : 'full'}`);
  history.replaceState(null, '', `#${parts.join('&')}`);
}
