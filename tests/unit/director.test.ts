import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normaliseCommand } from '../../src/data/normalise';
import type { Command } from '../../src/data/types';
import { Store } from '../../src/model/store';
import { AntSwarm } from '../../src/scene/ants';
import { Director } from '../../src/scene/director';
import { RIDE_CAP } from '../../src/scene/geography';
import type { World } from '../../src/scene/world';

const world = { setLanes() {}, setOverflow() {}, setDelivered() {} } as unknown as World;

const retrying = (id: string, at: number): Command =>
  normaliseCommand({
    id,
    name: 'CreateChunkCommand',
    state: 'RUNNING',
    stage: 'RETRYING',
    attempt: 2,
    max_attempts: 5,
    waiting_at: at,
    running_at: at,
    updated_at: at,
  })!;

function setUp() {
  const store = new Store();
  const swarm = new AntSwarm(200);
  swarm.reducedMotion = true;
  const director = new Director(swarm, world);
  const apply = (commands: Command[], now: number) => director.apply(store, store.merge(commands, now));
  return { store, swarm, apply };
}

describe('Director', () => {
  it('sends ants that lose their place on the helter skelter off it, so they leave', () => {
    const { swarm, apply } = setUp();
    const first = Array.from({ length: RIDE_CAP }, (_, i) => retrying(`late-${i}`, 10_000 + i));
    apply(first, 10_000 + RIDE_CAP);
    for (let i = 0; i < 50; i++) swarm.update(0.1);
    expect(first.every((c) => swarm.get(c.id)?.ride)).toBe(true);

    // Older retries take every place, so the first ants are no longer drawn.
    apply(Array.from({ length: RIDE_CAP }, (_, i) => retrying(`early-${i}`, 1_000 + i)), 20_000);
    const leaving = first.map((c) => swarm.get(c.id)).filter((a) => a?.exit);
    expect(leaving.length).toBe(RIDE_CAP);
    expect(leaving.every((a) => a!.ride === null)).toBe(true);
    for (let i = 0; i < 50; i++) swarm.update(0.1);
    expect(first.some((c) => swarm.get(c.id))).toBe(false);
  });

  it('sends an ant off the helter skelter when its command is forgotten', () => {
    const { store, swarm, apply } = setUp();
    apply([retrying('a', 1_000)], 1_000);
    for (let i = 0; i < 50; i++) swarm.update(0.1);
    expect(swarm.get('a')?.ride).not.toBeNull();
    store.entries.delete('a');
    apply([], 2_000);
    expect(swarm.get('a')?.ride).toBeNull();
    for (let i = 0; i < 50; i++) swarm.update(0.1);
    expect(swarm.get('a')).toBeUndefined();
  });

  it('colours a re-spawned ant for its stage, not from a cached tint', () => {
    const { store, swarm, apply } = setUp();
    const unknown = (at: number) => normaliseCommand({ id: 'u', name: 'CreateChunkCommand', state: 'SOMETHING_NEW', updated_at: at })!;
    apply([unknown(1_000)], 1_000);
    expect(swarm.get('u')?.tint).toBe('unknown');
    swarm.remove(swarm.get('u')!);
    store.entries.delete('u');
    apply([unknown(2_000)], 2_000);
    const ant = swarm.get('u')!;
    // Unknown ants are drawn grey, whatever their type's colour.
    const body = (swarm as unknown as { body: THREE.InstancedMesh }).body;
    const colour = new THREE.Color();
    body.getColorAt(ant.slot, colour);
    expect(colour.getHexString()).toBe(new THREE.Color('#9e9e9e').getHexString());
  });
});
