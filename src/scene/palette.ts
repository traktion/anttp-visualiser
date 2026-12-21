import type { VisualStage } from '../data/types';

/** Shapes of the items ants carry. Each command type has a colour and a shape, so colour is never the only clue. */
export const ITEM_SHAPES = ['crate', 'barrel', 'cube', 'arrow', 'ball'] as const;
export type ItemShape = (typeof ITEM_SHAPES)[number];

export interface CommandStyle {
  label: string;
  /** Ant body colour. */
  color: string;
  item: ItemShape;
}

const KNOWN: Record<string, CommandStyle> = {
  CreatePublicDataCommand: { label: 'Public data', color: '#f08a5d', item: 'crate' },
  CreateArchiveCommand: { label: 'Archive', color: '#b56576', item: 'barrel' },
  CreateChunkCommand: { label: 'Chunk', color: '#5fa8d3', item: 'cube' },
  CreatePointerCommand: { label: 'New pointer', color: '#3bb273', item: 'arrow' },
  UpdatePointerCommand: { label: 'Pointer update', color: '#8bd17c', item: 'arrow' },
};

const SPARE_COLOURS = ['#7d8597', '#a0c4ff', '#ffadad', '#caffbf', '#bdb2ff', '#ffd6a5'];

/** Turns `CreateFooBarCommand` into `Create foo bar`. */
export function prettyName(name: string): string {
  const words = name
    .replace(/Command$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : name;
}

const cache = new Map<string, CommandStyle>();

export function styleFor(name: string): CommandStyle {
  const known = KNOWN[name];
  if (known) return known;
  let s = cache.get(name);
  if (!s) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    s = { label: prettyName(name), color: SPARE_COLOURS[h % SPARE_COLOURS.length], item: 'ball' };
    cache.set(name, s);
  }
  return s;
}

export const KNOWN_STYLES: ReadonlyArray<[string, CommandStyle]> = Object.entries(KNOWN);

/** How each stage looks, for the legend and the details panel. */
export interface StageStyle {
  label: string;
  /** Short badge shown over the ant, if any. */
  badge?: string;
  /** Badge background. */
  tone?: 'warn' | 'bad' | 'info' | 'calm';
  description: string;
}

export const STAGE_STYLES: Record<VisualStage, StageStyle> = {
  NEEDS_APPROVAL: { label: 'Needs approval', badge: '✋', tone: 'info', description: 'Waits at the guard post until it is allowed in chrome://queue' },
  OFFLINE: { label: 'Restored, offline', badge: 'z', tone: 'calm', description: 'Asleep in the nest, waiting for the network' },
  QUEUED: { label: 'Queued', description: 'Waits in line on its queue’s rope bridge' },
  BLOCKED: { label: 'Blocked', badge: '⛔', tone: 'warn', description: 'Stopped, with a line to the ant it is waiting for' },
  EXECUTING: { label: 'Executing', description: 'Walks the red carpet to the colony: no payment needed' },
  BATCHING: { label: 'Batching', description: 'Waits in its payment batch’s line until the traffic cop lets it through' },
  QUOTING: { label: 'Quoting', badge: '¤', tone: 'calm', description: 'Asks for a price at the toll booth' },
  PAYING: { label: 'Paying', badge: '¤', tone: 'calm', description: 'Pays at the toll booth, and the barrier lifts to let it through' },
  STORING: { label: 'Storing', description: 'Carries its item along the road; it fills up as chunks are stored' },
  CHECKING_PAYMENT: { label: 'Checking payment', badge: '?', tone: 'warn', description: 'Scanned under the gantry while AntTP finds out if its payment went through' },
  RETRYING: { label: 'Retrying', badge: '↻', tone: 'warn', description: 'Rides the helter skelter until it tries again, with its attempt number and a countdown' },
  COMPLETED: { label: 'Completed', description: 'Carries its item into the colony' },
  FAILED: { label: 'Failed', badge: '✖', tone: 'bad', description: 'On its back in the pit, marked by the kind of error' },
  DUPLICATE: { label: 'Duplicate', description: 'Drops its item and wanders off' },
  CANCELLED: { label: 'Cancelled', description: 'Drops its item and wanders off' },
  ABORTED: { label: 'Aborted', description: 'Drops its item and wanders off' },
  UNKNOWN: { label: 'Unknown', badge: '?', tone: 'calm', description: 'A state this page doesn’t know yet; grey, with a question mark' },
};

/** Badges for failed commands, by the kind of error. */
export const ERROR_BADGES: Record<string, { badge: string; label: string; description: string }> = {
  RECOVERABLE: { badge: '!', label: 'Gave up', description: 'A recoverable error, but it ran out of attempts' },
  UNRECOVERABLE: { badge: '✖', label: 'Unrecoverable', description: 'Can’t succeed; it has to be sent again' },
  UNRESOLVED: { badge: '?', label: 'Unresolved', description: 'May have been paid for. Retry it from chrome://queue' },
};

export const GROUND = '#bfe3a5';
export const TRAIL = '#e8d3a2';
