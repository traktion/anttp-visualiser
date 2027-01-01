#!/usr/bin/env node
/**
 * Builds AntPatrol and publishes it through AntTP as an archive.
 *
 *   node scripts/publish.mjs                     build, and store the archive on this AntTP only (x-store-type: disk)
 *   node scripts/publish.mjs --network           ...then push the same archive to the network
 *   node scripts/publish.mjs --network --pnr     ...then point the PNR name `antpatrol` at it
 *   node scripts/publish.mjs --push <address>    push an archive already stored on disk, without uploading it again
 *
 * Options:
 *   --proxy <host:port>   AntTP to use as the proxy (default localhost:18888, or $ANTTP_PROXY)
 *   --name <name>         PNR name (default antpatrol)
 *   --no-build            upload dist/ as it is
 *   --dir <dir>           directory to upload (default dist)
 *
 * It only uses Node's standard library. Requests go through AntTP as an HTTP proxy, as the API
 * is only served on the host v1.rest.api.
 */
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};

if (flag('help') || flag('h')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 17).map((l) => l.replace(/^ \*  ?/, '')).join('\n'));
  process.exit(0);
}

const proxy = option('proxy', process.env.ANTTP_PROXY ?? 'localhost:18888');
const [proxyHost, proxyPort = '18888'] = proxy.replace(/^https?:\/\//, '').split(':');
const name = option('name', 'antpatrol');
const dir = join(root, option('dir', 'dist'));
const pushOnly = option('push', null);
const toNetwork = flag('network') || pushOnly !== null;
const pnr = flag('pnr');
const API = 'http://v1.rest.api';
const ADDRESS = /^[0-9a-f]{64}$/;

/** Sends a request to the API through AntTP. */
function api(method, path, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: proxyHost, port: Number(proxyPort), method, path: API + path, headers: { host: 'v1.rest.api', accept: 'application/json', ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode ?? 0, text, json });
        });
      },
    );
    req.on('error', (e) => reject(new Error(`Can't reach AntTP at ${proxy}: ${e.message}`)));
    if (body) req.write(body);
    req.end();
  });
}

function ok(res, what) {
  if (res.status < 200 || res.status >= 300) throw new Error(`${what} failed with ${res.status}: ${res.text.slice(0, 500)}`);
  return res.json;
}

function files(from) {
  const out = [];
  for (const entry of readdirSync(from)) {
    const full = join(from, entry);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

/** Builds a multipart body with each file under `files`, named by its path in the archive. */
async function multipart(paths) {
  const form = new FormData();
  for (const p of paths) {
    const inArchive = relative(dir, p).split(sep).join('/');
    form.append('files', new Blob([readFileSync(p)]), inArchive);
  }
  const req = new Request('http://localhost/', { method: 'POST', body: form });
  return { body: Buffer.from(await req.arrayBuffer()), type: req.headers.get('content-type') };
}

/**
 * Waits for the commands queued by a write to finish, and reports what they did. Uses the
 * `command_ids` the write returned, or else the commands that write the address.
 */
async function waitFor(address, ids) {
  process.stdout.write('Waiting for the network upload');
  for (let i = 0; i < 600; i++) {
    let items;
    /** Commands AntTP no longer lists. It lists a command as soon as it is queued, so these have finished. */
    let gone = 0;
    if (ids.length) {
      items = [];
      for (const id of ids) {
        const res = await api('GET', `/commands/${encodeURIComponent(id)}`);
        if (res.status === 404) gone++;
        else items.push(ok(res, `Looking up command ${id}`));
      }
    } else {
      const res = await api('GET', `/commands?address=${address}&limit=100`);
      items = ok(res, 'Listing commands')?.items ?? [];
    }
    const open = items.filter((c) => c.state === 'WAITING' || c.state === 'RUNNING');
    // ABORTED (e.g. cancelled in chrome://queue), FAILED, or a state this script doesn't know.
    const failed = items.filter((c) => c.state !== 'WAITING' && c.state !== 'RUNNING' && c.state !== 'COMPLETED');
    if (failed.length) {
      console.log('');
      throw new Error(
        `Upload didn't finish: ${failed.map((c) => `${c.id} ${c.state}${c.stage ? ` ${c.stage}` : ''}${c.error?.message ? ` (${c.error.message})` : ''}`).join('; ')}. See chrome://queue.`,
      );
    }
    if ((items.length || gone) && open.length === 0) {
      const done = items.map((c) => `${c.name} ${c.state}${c.stage ? ` ${c.stage}` : ''}`);
      if (gone) done.push(`${gone} no longer listed, so can't be checked`);
      console.log(` done (${done.join(', ')}).`);
      return;
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log('');
  throw new Error('Gave up waiting after 20 minutes. Check chrome://queue.');
}

async function main() {
  let address = pushOnly;
  if (address !== null && !ADDRESS.test(address)) throw new Error(`Not an archive address: ${address}`);

  if (address === null) {
    if (!flag('no-build')) {
      console.log('Building...');
      execSync('npm run build', { cwd: root, stdio: 'inherit' });
    }
    const paths = files(dir);
    const nested = paths.filter((p) => relative(dir, p).includes(sep));
    // AntTP keeps only the file name of each upload, so folders would be lost.
    if (nested.length) throw new Error(`Files in folders can't be uploaded in one go: ${nested.map((p) => relative(dir, p)).join(', ')}`);
    if (!paths.some((p) => relative(dir, p) === 'index.html') || !paths.some((p) => relative(dir, p) === 'app-config.json'))
      throw new Error(`${dir} needs index.html and app-config.json`);
    console.log(`Uploading ${paths.length} files to AntTP's disk cache (not the network yet)...`);
    const { body, type } = await multipart(paths);
    const res = ok(await api('POST', '/multipart/archives', { body, headers: { 'content-type': type, 'content-length': String(body.length), 'x-store-type': 'disk' } }), 'Uploading the archive');
    address = res?.address;
    if (!address || !ADDRESS.test(address)) throw new Error(`AntTP didn't return an archive address: ${JSON.stringify(res)}`);
    console.log(`\nArchive: ${address}\n`);
    console.log('Try it through AntTP before pushing it to the network:');
    console.log(`  by path:     http://${proxyHost}:${proxyPort}/${address}/`);
    console.log(`  by address:  http://${address}/   (with AntTP as the browser's proxy)`);
    console.log('Each origin needs adding to --cors-allowed-origins for the live view (see the README).\n');
  }

  if (!toNetwork) {
    console.log(`To publish it:  node scripts/publish.mjs --push ${address}${pnr ? ' --pnr' : ''}`);
    if (pnr) console.log(`(--pnr needs the archive on the network, so ${name} wasn't changed.)`);
    return;
  }

  console.log('Pushing the archive to the network...');
  const pushed = ok(await api('POST', `/archives/${address}`, { headers: { 'x-store-type': 'network', 'content-length': '0' } }), 'Pushing the archive');
  if (pushed?.address && pushed.address !== address) console.log(`Note: AntTP returned ${pushed.address} for the pushed archive.`);
  // IDs are strings: never parse them as numbers.
  const ids = Array.isArray(pushed?.command_ids) ? pushed.command_ids.map(String) : [];
  if (ids.length === 0) console.log('(AntTP queued no commands: the archive may already be on the network.)');
  else await waitFor(address, ids);
  console.log(`Published: http://${address}/`);

  if (!pnr) return;
  const record = { address, record_type: 'A', ttl: 60 };
  const existing = await api('GET', `/pnr/${name}`);
  const zone = JSON.stringify({ name, records: { '': record } });
  let res;
  if (existing.status === 404) {
    console.log(`Registering ${name} as a mutable PNR zone, owned by this AntTP's --app-private-seed...`);
    const created = await api('POST', '/pnr/mutable', { body: zone, headers: { 'content-type': 'application/json' } });
    if (created.status === 400 && /already final/.test(created.text))
      throw new Error(
        `${name} is already claimed: its public pointer is final, but leads to a personal pointer that this AntTP's ` +
          `--app-private-seed doesn't own, or that was never created (e.g. AntTP stopped during an earlier registration). ` +
          `Run this again on an AntTP with the seed that first registered ${name}, or use --name for another name.`,
      );
    res = ok(created, `Registering ${name}`);
  } else {
    ok(existing, `Looking up ${name}`);
    console.log(`Pointing ${name} at the new archive...`);
    res = ok(await api('PATCH', `/pnr/${name}`, { body: zone, headers: { 'content-type': 'application/json' } }), `Updating ${name}`);
  }
  // The zone chunk and pointers are written by queued commands. Don't stop AntTP until they finish.
  const zoneIds = Array.isArray(res?.command_ids) ? res.command_ids.map(String) : [];
  if (zoneIds.length) await waitFor(address, zoneIds);
  console.log(`Done: http://${name}/ (it may take up to the record's ttl, 60 seconds, to change).`);
}

main().catch((e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
