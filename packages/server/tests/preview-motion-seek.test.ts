import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { PREVIEW_BRIDGE_SOURCE } from '../src/preview-bridge.js';

it('forwards trusted editor seeks to frame-driven motion renderers', () => {
  const listeners: Record<string, (event: any) => void> = {};
  const emitted: any[] = [];
  const parent = {postMessage: () => {}};
  const window = {parent, addEventListener: (name: string, callback: (event: any) => void) => {listeners[name] = callback;}, dispatchEvent: (event: any) => {emitted.push(event);}};
  const document = {querySelectorAll: () => [], querySelector: () => null, getElementById: () => null};
  runInNewContext(PREVIEW_BRIDGE_SOURCE, {window, document, CustomEvent: class {constructor(public type: string, public options: any) {}}, CSS: {escape: (value: string) => value}});
  listeners.message!({source: {}, origin: 'http://127.0.0.1:1234', data: {type: 'KANVIS_PREVIEW_SEEK', time: 7}});
  expect(emitted).toHaveLength(0);
  for (const time of [7, 1.5, 0]) {
    listeners.message!({source: parent, origin: 'http://127.0.0.1:1234', data: {type: 'KANVIS_PREVIEW_SEEK', time}});
  }
  expect(emitted.map(event => [event.type, event.options.detail.time])).toEqual([['hf-seek', 7], ['hf-seek', 1.5], ['hf-seek', 0]]);
});
