import type { ItemShape } from '../scene/palette';

/** Creates an element. Text is only ever set with textContent, as command data is untrusted. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; title?: string; attrs?: Record<string, string> } = {},
  children: (Node | null | undefined | false)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.className) el.className = props.className;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.title) el.title = props.title;
  for (const [k, v] of Object.entries(props.attrs ?? {})) el.setAttribute(k, v);
  for (const c of children) if (c) el.appendChild(c);
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';

/** A small picture of an item shape, for the legend and details panel. */
export function shapeIcon(shape: ItemShape, color: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('shape-icon');
  const el = (name: string, attrs: Record<string, string>): void => {
    const e = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.setAttribute('stroke', '#3b2f2a');
    e.setAttribute('stroke-width', '1.4');
    if (!attrs.fill) e.setAttribute('fill', color);
    svg.appendChild(e);
  };
  switch (shape) {
    case 'crate':
      el('rect', { x: '3', y: '5', width: '14', height: '11', rx: '1' });
      el('path', { d: 'M3 9h14', fill: 'none' });
      break;
    case 'barrel':
      el('rect', { x: '5', y: '3', width: '10', height: '14', rx: '4' });
      break;
    case 'cube':
      el('rect', { x: '5', y: '5', width: '10', height: '10' });
      break;
    case 'arrow':
      el('path', { d: 'M3 4l14 6-14 6z' });
      break;
    default:
      el('circle', { cx: '10', cy: '10', r: '6.5' });
  }
  return svg;
}

export function formatBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

export function formatAgo(at: number, now: number): string {
  const s = Math.round((now - at) / 1000);
  if (s < 0) return `in ${formatDuration(-s)}`;
  if (s < 1) return 'just now';
  return `${formatDuration(s)} ago`;
}

export function formatDuration(s: number): string {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function formatTime(at: number): string {
  return new Date(at).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
