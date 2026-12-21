import { ApiError } from '../data/live/liveSource';
import { h } from './dom';

export interface ConnectionActions {
  retry(): void;
  demo(): void;
}

/**
 * The origin to add to `--cors-allowed-origins`. Chromium-anttp shows `anttp://` pages, but they
 * reach AntTP as `http://` (see AntTP's REST docs), so that is the form to list.
 */
export function pageOrigin(origin: string = location.origin): string | null {
  if (!origin || origin === 'null') return null;
  return origin.replace(/^anttp:/i, 'http:');
}

/**
 * Explains why the live view can't read AntTP's API, and how to fix it: usually by adding the
 * page's origin to `--cors-allowed-origins`. Offers the demo instead.
 */
export class ConnectionPanel {
  /** The failure shown, or null when hidden. */
  failure: string | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly actions: ConnectionActions,
  ) {
    root.hidden = true;
  }

  show(error: unknown, attempts: number): void {
    const failure = error instanceof ApiError ? error.failure : 'blocked';
    const message = error instanceof Error ? error.message : String(error);
    // Rebuilding would lose focus and any selection in the origin box, so only do it when the
    // kind of failure changes. The retry count is updated in place.
    if (this.failure === failure && !this.root.hidden) {
      this.setAttempts(attempts);
      return;
    }
    this.failure = failure;
    this.root.replaceChildren(...(failure === 'http' || failure === 'parse' ? this.badAnswer(error, message) : this.blocked(message)), this.footer());
    this.root.hidden = false;
    this.setAttempts(attempts);
  }

  hide(): void {
    this.failure = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  private blocked(message: string): Node[] {
    const origin = pageOrigin();
    const parts: Node[] = [
      h('h2', { text: 'AntPatrol can’t read AntTP’s commands' }),
      h('p', {
        text: 'AntTP only lets pages from origins you trust read its API. Add this page’s origin to AntTP’s --cors-allowed-origins option, then try again.',
      }),
    ];
    if (origin) {
      const box = h('input', { className: 'origin-box', attrs: { type: 'text', readonly: '', value: origin, 'aria-label': 'This page’s origin', spellcheck: 'false' } });
      const copy = h('button', { className: 'button', text: 'Copy', attrs: { type: 'button' } });
      copy.onclick = () => void copyText(box, copy);
      parts.push(
        h('div', { className: 'origin-row' }, [box, copy]),
        h('p', { text: 'For example, start AntTP with:' }),
        h('pre', { className: 'code', text: `--cors-allowed-origins ${origin}` }),
        h('p', { className: 'muted', text: 'Separate several origins with commas. Only list pages you trust, as they can spend from your wallet.' }),
      );
    } else {
      parts.push(h('p', { text: 'This page has no origin that AntTP can allow (it may have been opened from a file). Open it through AntTP instead.' }));
    }
    parts.push(
      h('details', {}, [
        h('summary', { text: 'Other things to check' }),
        h('ul', {}, [
          h('li', { text: 'AntTP is running, and this browser uses it as its proxy (or is chromium-anttp).' }),
          h('li', { text: 'Opened as antpatrol, the origin is http://antpatrol. Opened by address, it is http://<address>. Opened by path, it is AntTP’s own address, e.g. http://localhost:18888.' }),
        ]),
        h('p', { className: 'muted', text: message }),
      ]),
    );
    return parts;
  }

  private badAnswer(error: unknown, message: string): Node[] {
    const status = error instanceof ApiError ? error.status : null;
    const hint =
      status === 400 || status === 404
        ? 'This AntTP may be older than AntPatrol needs. It needs the commands API with paging, filters and queues (traktion/AntTP#314).'
        : 'AntTP answered, but not in a way AntPatrol understands. It will keep trying.';
    return [h('h2', { text: 'AntTP’s commands API answered with an error' }), h('p', { text: hint }), h('p', { className: 'muted', text: message })];
  }

  private footer(): Node {
    const retry = h('button', { className: 'button', text: 'Try again', attrs: { type: 'button', 'data-action': 'retry' } });
    retry.onclick = () => this.actions.retry();
    const demo = h('button', { className: 'button', text: 'Show the demo instead', attrs: { type: 'button', 'data-action': 'demo' } });
    demo.onclick = () => this.actions.demo();
    return h('div', { className: 'connection-foot' }, [retry, demo, h('span', { className: 'muted attempts' })]);
  }

  private setAttempts(attempts: number): void {
    const el = this.root.querySelector('.attempts');
    if (el) el.textContent = attempts > 1 ? `Tried ${attempts} times. Still trying.` : 'Still trying.';
  }
}

/** Copies, falling back to selecting the text, as `http://antpatrol` isn't a secure context. */
async function copyText(box: HTMLInputElement, button: HTMLButtonElement): Promise<void> {
  box.focus();
  box.select();
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(box.value);
      ok = true;
    }
  } catch {
    /* fall through */
  }
  if (!ok) {
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
  }
  button.textContent = ok ? 'Copied' : 'Press Ctrl+C';
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}
