import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { webcrypto } from 'node:crypto';

test('screencast coordinate changes start a new keyframe without making every frame a keyframe', async () => {
  const event = () => ({ addListener() {} });
  let encodes = 0;
  const context = createContext({
    console, crypto: webcrypto, TextEncoder, setTimeout() { return 1; }, clearTimeout() {},
    chrome: {
      storage: { local: { get(_keys: any, cb: any) { cb({ enabled: false }); } } },
      alarms: { onAlarm: event() },
      runtime: {
        onMessage: event(), lastError: null,
        async sendMessage(message: any) {
          if (message.operation !== 'encode') return {};
          encodes++;
          return { type: message.keyFrame ? 'key' : 'delta', data: 'encoded', width: 100, height: 100 };
        },
      },
      tabs: { onZoomChange: event(), onRemoved: event(), async get(id: number) { return { id, url: 'https://test.example' }; } },
      debugger: {
        onEvent: event(), onDetach: event(),
        attach(_target: any, _version: any, cb: any) { cb(); },
        detach(_target: any, cb?: any) { cb?.(); return Promise.resolve(); },
        sendCommand(_target: any, _method: any, _params: any, cb: any) { cb({}); },
      },
    },
  });
  context.importScripts = (file: string) => runInContext(readFileSync('extension/' + file, 'utf8'), context);
  runInContext(readFileSync('extension/background.js', 'utf8'), context);
  const lease = await runInContext("handleAction('cdp.retain', {tabId:1})", context);
  const frame = async (sequence: number, width: number, image: string, keyFrame = false, height = 100) => {
    context.layout = { width, height };
    context.frame = { sequence, data: image, metadata: { deviceWidth: 160 } };
    context.params = { tabId: 1, leaseId: lease.leaseId, since: sequence - 1, keyFrame };
    runInContext('Object.assign(debuggerLeases.get(1), {capture:true,frame,layout,captureId:1})', context);
    return await runInContext("handleAction('cdp.frames', params)", context);
  };
  expect((await frame(1, 100, 'first', true)).frame.video.type).toBe('key');
  expect((await frame(2, 101, 'second')).frame.video.type).toBe('key');
  expect((await frame(3, 101, 'third')).frame.video.type).toBe('delta');
  expect((await frame(4, 102, 'third')).frame.video.type).toBe('key');
  expect((await frame(5, 102, 'third')).frame).toBeNull();
  expect(encodes).toBe(4);
  expect((await frame(6, 102, 'third', false, 120)).frame.video.type).toBe('key');
  expect((await frame(7, 102, 'third', true, 120)).frame.video.type).toBe('key');
  expect(encodes).toBe(6);
  context.stale = { tabId: 1, leaseId: lease.leaseId, method: 'Input.dispatchMouseEvent', captureId: 0 };
  const error = await runInContext("handleAction('cdp', stale).catch(e => e.message)", context);
  expect(error).toContain('Viewport changed');
});
