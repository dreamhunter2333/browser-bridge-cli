import { Command, Option } from 'commander';
import { writeFileSync } from 'node:fs';
import { getActiveClientId, request } from './client.js';
import { parseId } from './groups.js';

export type Target = { tabId: number; clientId: string; send: typeof request };
export const domHelpers = `
const deepElements=(root=document)=>{const all=[...root.querySelectorAll('*')];return all.flatMap(el=>[el,...(el.shadowRoot?deepElements(el.shadowRoot):[])])};
const roleOf=el=>el.getAttribute('role')||({BUTTON:'button',SELECT:'combobox',TEXTAREA:'textbox',A:el.hasAttribute('href')?'link':'generic',INPUT:({checkbox:'checkbox',radio:'radio',button:'button',submit:'button',range:'slider'}[el.type]||'textbox')}[el.tagName])||'generic';
const nameOf=el=>el.getAttribute('aria-label')||(el.getAttribute('aria-labelledby')||'').split(/\\s+/).map(id=>el.getRootNode().getElementById?.(id)?.textContent||'').join(' ').trim()||[...(el.labels||[])].map(label=>label.textContent).join(' ').trim()||el.getAttribute('alt')||(el.textContent||'').trim();
const query=selector=>{
  const nth=selector.match(/^(.*?)\\s*>>\\s*nth=(-?\\d+)$/);if(nth){const el=query(nth[1]).at(Number(nth[2]));return el?[el]:[]}
  if(selector.startsWith('xpath=')){const result=document.evaluate(selector.slice(6),document,null,XPathResult.ORDERED_NODE_ITERATOR_TYPE,null),nodes=[];let node;while(node=result.iterateNext())if(node.nodeType===1)nodes.push(node);return nodes}
  if(selector.startsWith('loc=href:')){const href=selector.slice(9);return deepElements().filter(el=>el.getAttribute('href')===href||el.href===href)}
  selector=selector.replace(/^(?:loc=css:|css=)/,'');
  const role=selector.match(/^(?:loc=role:|role=)([\\w-]+)(?:\\[name=(['"])(.*?)\\2\\])?$/);
  if(role)return deepElements().filter(el=>roleOf(el)===role[1]&&(role[3]===undefined||nameOf(el)===role[3]));
  if(selector.startsWith('text=')){let value=selector.slice(5),exact=/^(['"]).*\\1$/.test(value);if(exact)value=value.slice(1,-1);const normalized=s=>s.replace(/\\s+/g,' ').trim();const matches=deepElements().filter(el=>exact?normalized(el.textContent||'')===normalized(value):normalized(el.textContent||'').toLowerCase().includes(normalized(value).toLowerCase()));return [...new Set(matches.filter(el=>!matches.some(child=>child!==el&&el.contains(child))).map(el=>el.closest('button,a,input,label,[role]')||el))]}
  const collect=root=>[...root.querySelectorAll(selector),...[...root.querySelectorAll('*')].flatMap(el=>el.shadowRoot?collect(el.shadowRoot):[])];return collect(document);
};
const hitAt=(x,y)=>{let hit=document.elementFromPoint(x,y);while(hit?.shadowRoot){const next=hit.shadowRoot.elementFromPoint(x,y);if(!next||next===hit)break;hit=next}return hit};
`;
const cdp = (target: Target, method: string, params: Record<string, unknown> = {}) => target.send('cdp', { tabId: target.tabId, method, params, keepAttached: true }, target.clientId) as Promise<any>;
async function evaluate(target: Target, expression: string, returnByValue = true) {
  const result = await cdp(target, 'Runtime.evaluate', { expression, returnByValue, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return returnByValue ? result.result.value : result.result;
}
async function resolvePageSelector(selector: string, target: Target) {
  if (!/^@\d+$/.test(selector)) return selector;
  const id = parseId(selector.slice(1));
  const { object } = await cdp(target, 'DOM.resolveNode', { backendNodeId: id });
  const result = await cdp(target, 'Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(id){if(this.nodeType!==1)throw Error("Reference is not an element");this.setAttribute("data-browser-bridge-ref",id)}', arguments: [{ value: String(id) }] });
  if (result.exceptionDetails) throw new Error('Reference is not an element; take a new snapshot');
  return `[data-browser-bridge-ref="${id}"]`;
}
function elementScript(selector: string, action: string, visible = true) {
  return `(()=>{${domHelpers}const matches=query(${JSON.stringify(selector)})${visible ? '.filter(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&[...el.getClientRects()].some(r=>r.width>0&&r.height>0))' : ''};if(matches.length!==1)throw Error('Expected one matching element, found '+matches.length);const el=matches[0];${action}})()`;
}
async function waitFor(check: () => Promise<any>, timeout: number) {
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 300000) throw new Error('Timeout must be between 0 and 300000 ms');
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return { ok: true };
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  } while (true);
  throw new Error(`Condition not met within ${timeout} ms`);
}
export const visibilityHelpers = `
  ${domHelpers}
  const visible = el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    && Array.from(el.getClientRects()).some(r => r.width > 0 && r.height > 0);
  const inViewport = el => Array.from(el.getClientRects()).some(r =>
    r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight);
`;

export type InputPoint = { x: number; y: number };
async function inputPoint(target: Target, selector?: string, coordinates?: InputPoint): Promise<InputPoint> {
  if (coordinates) return coordinates;
  if (selector) selector = await resolvePageSelector(selector, target);
  return await evaluate(target, `(async () => {
    if (${selector == null}) return { x: innerWidth / 2, y: innerHeight / 2 };
    ${visibilityHelpers}
    const matches = query(${JSON.stringify(selector ?? '')}).filter(visible);
    if (matches.length !== 1) throw new Error('Expected one visible element, found ' + matches.length);
    const el = matches[0];
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!el.isConnected || !visible(el)) throw new Error('Element is no longer visible');
    for (const r of el.getClientRects()) {
      const left = Math.max(0, r.left), right = Math.min(innerWidth, r.right);
      const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom);
      if (right <= left || bottom <= top) continue;
      const x = (left + right) / 2, y = (top + bottom) / 2;
      const hit = hitAt(x, y);
      if (hit && (hit === el || el.contains(hit))) return { x, y };
    }
    throw new Error('Element is outside the viewport or covered by another element');
  })()`) as InputPoint;
}

export async function moveToInput(target: Target, selector?: string, coordinates?: InputPoint): Promise<InputPoint> {
  let point = await inputPoint(target, selector, coordinates);
  for (let attempt = 0; attempt < 3; attempt++) {
    await cdp(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    if (selector == null) return point;
    const next = await inputPoint(target, selector);
    if (next.x === point.x && next.y === point.y) return point;
    point = next;
  }
  throw new Error('Element did not stay under the pointer');
}

export async function sendInputPair(target: Target, method: string, down: Record<string, unknown>, up: Record<string, unknown>) {
  try {
    await cdp(target, method, down);
  } catch (error) {
    await cdp(target, method, up).catch(() => {});
    throw error;
  }
  await cdp(target, method, up);
}

export async function clickPage(target: Target, selector?: string, coordinates?: InputPoint, button = 'left', count = 1) {
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    const point = await moveToInput(target, selector, coordinates);
    await sendInputPair(target, 'Input.dispatchMouseEvent', {
      type: 'mousePressed', ...point, button,
      buttons: ({ left: 1, right: 2, middle: 4 } as Record<string, number>)[button], clickCount,
    }, {
      type: 'mouseReleased', ...point, button, buttons: 0, clickCount,
    });
  }
}

export async function scrollPage(target: Target, deltaX: number, deltaY: number, selector?: string, coordinates?: InputPoint) {
  const point = await inputPoint(target, selector, coordinates);
  await cdp(target, 'Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX, deltaY });
}

export async function snapshotPage(target: Target) {
  await cdp(target, 'Accessibility.enable');
  const { nodes } = await cdp(target, 'Accessibility.getFullAXTree');
  return nodes.filter((n: any) => !n.ignored).map((n: any) => ({ id: n.nodeId, role: n.role?.value, name: n.name?.value, value: n.value?.value, ref: n.backendDOMNodeId ? '@' + n.backendDOMNodeId : undefined, children: n.childIds, properties: n.properties }));
}

export async function fillPage(target: Target, selector: string, text: string) {
  selector = await resolvePageSelector(selector, target);
  await evaluate(target, elementScript(selector, `if(el.disabled||el.readOnly)throw Error('Field is disabled or read-only');if(!(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement||el.isContentEditable))throw Error('Element is not editable');if(el instanceof HTMLInputElement&&!['text','search','url','tel','email','password'].includes(el.type))throw Error('Unsupported input type');el.scrollIntoView({block:'center'});el.focus();if(el.isContentEditable){const range=document.createRange();range.selectNodeContents(el);const selection=getSelection();selection.removeAllRanges();selection.addRange(range)}else el.select();`));
  if (text) await cdp(target, 'Input.insertText', { text });
  else {
    await cdp(target, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await cdp(target, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }
  return { ok: true };
}

export async function waitPage(target: Target, selector: string, opts: { state: string; timeout: number }) {
  selector = await resolvePageSelector(selector, target);
  return waitFor(() => evaluate(target, `(()=>{${domHelpers}const els=query(${JSON.stringify(selector)});const visible=els.some(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&[...el.getClientRects()].some(r=>r.width>0&&r.height>0));return ${JSON.stringify(opts.state)}==='visible'?visible:${JSON.stringify(opts.state)}==='hidden'?!visible:${JSON.stringify(opts.state)}==='attached'?els.length>0:!els.length})()`), opts.timeout);
}

export function registerPageCommands(program: Command) {
  function command(name: string, description: string) {
    return program.command(name).description(description).option('-t, --tab <id>', 'Target tab ID', parseId).option('-k, --keep-attached', 'Keep debugger attached');
  }
  async function run(opts: any, action: (target: Target) => Promise<any>) {
    const clientId = await getActiveClientId();
    const tabId = opts.tab ?? ((await request('tabs.current', {}, clientId)) as any).id;
    const target = { tabId, clientId, send: request };
    try { console.log(JSON.stringify(await action(target), null, 2)); }
    finally { if (!opts.keepAttached) await request('cdp.detach', { tabId }, clientId).catch(() => {}); }
  }
  command('snapshot', 'Read the accessibility tree; element references use @backendNodeId')
    .action(opts => run(opts, snapshotPage));
  command('focus <selector>', 'Focus one visible CSS match or snapshot reference')
    .action((selector, opts) => run(opts, async target => { selector = await resolvePageSelector(selector, target); await evaluate(target, elementScript(selector, 'el.scrollIntoView({block:"center"});el.focus();if(el.getRootNode().activeElement!==el)throw Error("Element is not focusable")')); return { ok: true }; }));
  command('fill <selector> <text>', 'Replace text in an editable field using native text input')
    .action((selector, text, opts) => run(opts, target => fillPage(target, selector, text)));
  command('select <selector> <values...>', 'Select native options by value or visible label')
    .action((selector, values, opts) => run(opts, async target => {
      selector = await resolvePageSelector(selector, target);
      return evaluate(target, elementScript(selector, `if(!(el instanceof HTMLSelectElement)||el.disabled)throw Error('Expected an enabled select');const values=${JSON.stringify(values)};if(!el.multiple&&values.length!==1)throw Error('Select allows only one option');const options=values.map(value=>[...el.options].find(o=>o.value===value||o.label===value));if(options.some(o=>!o||o.disabled||o.parentElement.disabled))throw Error('Option unavailable');for(const option of el.options)option.selected=options.includes(option);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return {values:[...el.selectedOptions].map(o=>o.value)};`));
    }));
  command('set-files <selector> <files...>', 'Set native file input paths on the browser machine')
    .action((selector, files, opts) => run(opts, async target => {
      selector = await resolvePageSelector(selector, target);
      const object = await evaluate(target, elementScript(selector, 'if(!(el instanceof HTMLInputElement)||el.type!=="file"||el.disabled)throw Error("Expected an enabled file input");return el', false), false);
      try { await cdp(target, 'DOM.setFileInputFiles', { objectId: object.objectId, files }); }
      finally { await cdp(target, 'Runtime.releaseObject', { objectId: object.objectId }); }
      return { ok: true };
    }));
  command('wait <selector>', 'Wait for a CSS selector state')
    .addOption(new Option('--state <state>', 'Required state').choices(['visible', 'hidden', 'attached', 'detached']).default('visible'))
    .option('--timeout <ms>', 'Maximum wait', Number, 10000)
    .action((selector, opts) => run(opts, target => waitPage(target, selector, opts)));
  command('wait-for <expression>', 'Wait for a page JavaScript condition')
    .option('--timeout <ms>', 'Maximum wait', Number, 10000)
    .action((expression, opts) => run(opts, target => waitFor(() => evaluate(target, expression), opts.timeout)));
  command('wait-event <method>', 'Wait for a buffered CDP event; start before triggering the action')
    .option('--timeout <ms>', 'Maximum wait', Number, 10000).option('--since <cursor>', 'Starting cursor', parseId, 0).option('--stream <id>', 'Existing event stream ID')
    .action((method, opts) => run(opts, async target => {
      let result: any;
      let streamId = opts.stream;
      await cdp(target, 'Page.enable');
      await waitFor(async () => {
        result = await request('cdp.events', { tabId: target.tabId, method, since: opts.since, streamId }, target.clientId);
        streamId = result.streamId;
        if (result.dropped || !result.attached) throw new Error('Event stream changed or overflowed; establish a new capture');
        return result.events.length > 0;
      }, opts.timeout);
      return result;
    }));
  command('wait-url <url>', 'Wait for an exact page URL')
    .option('--timeout <ms>', 'Maximum wait', Number, 10000)
    .action((url, opts) => run(opts, target => waitFor(() => evaluate(target, `location.href===${JSON.stringify(url)}`), opts.timeout)));
  command('wait-load', 'Wait for document loading state')
    .addOption(new Option('--state <state>', 'Required state').choices(['interactive', 'complete']).default('complete'))
    .option('--timeout <ms>', 'Maximum wait', Number, 10000)
    .action(opts => run(opts, target => waitFor(() => evaluate(target, opts.state === 'interactive' ? 'document.readyState!=="loading"' : 'document.readyState==="complete"'), opts.timeout)));
  command('dialog <action>', 'Accept or dismiss a JavaScript dialog (not browser permission prompts)')
    .option('--text <text>', 'Prompt response', '')
    .action((action, opts) => run(opts, async target => { if (!['accept', 'dismiss'].includes(action)) throw new Error('Use accept or dismiss'); await cdp(target, 'Page.handleJavaScriptDialog', { accept: action === 'accept', promptText: opts.text }); return { ok: true }; }));
  command('fetch <url>', 'Fetch inside the page with its cookies and CORS; optionally save a binary response')
    .option('--method <method>', 'HTTP method', 'GET').option('--headers <json>', 'Request headers JSON', '{}').option('--body <text>', 'Request body')
    .option('-o, --output <file>', 'Save response bytes on the CLI machine')
    .action((url, opts) => run(opts, async target => {
      const options = { method: opts.method, headers: JSON.parse(opts.headers), body: opts.body };
      const result = await evaluate(target, `(async()=>{const r=await fetch(${JSON.stringify(url)},${JSON.stringify(options)});const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length>16777216)throw Error('Response exceeds 16 MiB');let data='';for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192));return{ok:r.ok,status:r.status,statusText:r.statusText,url:r.url,headers:Object.fromEntries(r.headers),data:btoa(data)}})()`);
      const bytes = Buffer.from(result.data, 'base64'); delete result.data;
      if (opts.output) { writeFileSync(opts.output, bytes); return { ...result, path: opts.output, bytes: bytes.length }; }
      return { ...result, body: bytes.toString('utf8') };
    }));
  command('drag <source> <destination>', 'Drag between visible CSS targets using native mouse events')
    .option('--steps <count>', 'Intermediate moves (1–100)', Number, 12)
    .action((source, destination, opts) => run(opts, async target => {
      if (!Number.isInteger(opts.steps) || opts.steps < 1 || opts.steps > 100) throw new Error('Steps must be 1–100');
      const box = async (selector: string) => evaluate(target, elementScript(await resolvePageSelector(selector, target), 'const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const hit=hitAt(x,y);if(x<0||y<0||x>=innerWidth||y>=innerHeight||!hit||!(hit===el||el.contains(hit)))throw Error("Drag target is offscreen or covered");return {x,y}'));
      const start = await box(source), end = await box(destination);
      await cdp(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...start });
      let last = start;
      try {
        await cdp(target, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 1; i <= opts.steps; i++) { last = { x: start.x + (end.x - start.x) * i / opts.steps, y: start.y + (end.y - start.y) * i / opts.steps }; await cdp(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...last, button: 'left', buttons: 1 }); }
      } finally { await cdp(target, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...last, button: 'left', buttons: 0, clickCount: 1 }); }
      return { ok: true };
    }));
  command('mouse <phase> <x> <y>', 'Dispatch native down/up/move; retain attachment during a manual sequence')
    .addOption(new Option('--button <button>', 'Mouse button').choices(['left', 'right', 'middle', 'none']).default('left'))
    .option('--buttons <mask>', 'Held-button mask', Number)
    .action((phase, x, y, opts) => run(opts, async target => {
      if (!['down', 'up', 'move'].includes(phase)) throw new Error('Use down, up or move');
      if (![x, y].every(v => v.trim() && Number.isFinite(Number(v)) && Number(v) >= 0)) throw new Error('Coordinates must be non-negative finite numbers');
      const buttons = opts.buttons ?? (phase === 'down' ? ({ left: 1, right: 2, middle: 4, none: 0 } as any)[opts.button] : 0);
      if (!Number.isInteger(buttons) || buttons < 0 || buttons > 7) throw new Error('Buttons must be a bitmask from 0 to 7');
      await cdp(target, 'Input.dispatchMouseEvent', { type: ({ down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' } as any)[phase], x: Number(x), y: Number(y), button: opts.button, buttons, ...(phase !== 'move' ? { clickCount: 1 } : {}) });
      return { ok: true };
    }));
  for (const [name, delta] of [['back', -1], ['forward', 1]] as const) command(name, 'Navigate browser history')
    .action(opts => run(opts, async target => { const history = await cdp(target, 'Page.getNavigationHistory'); const entry = history.entries[history.currentIndex + delta]; if (!entry) throw new Error('No history entry'); await cdp(target, 'Page.navigateToHistoryEntry', { entryId: entry.id }); return { ok: true }; }));
  const downloads = program.command('downloads').description('Native browser downloads (files remain on the browser machine)');
  async function downloadAction(action: string, params: Record<string, unknown> = {}) {
    const clientId = await getActiveClientId();
    return request('downloads.' + action, params, clientId);
  }
  downloads.command('list [id]').description('List recent downloads or get one download').action(async id => console.log(JSON.stringify(await downloadAction('list', id === undefined ? {} : { id: parseId(id) }), null, 2)));
  downloads.command('start <url>').option('--filename <path>', 'Filename relative to browser downloads directory')
    .action(async (url, opts) => console.log(JSON.stringify(await downloadAction('start', { url, filename: opts.filename }))));
  for (const action of ['cancel', 'pause', 'resume']) downloads.command(action + ' <id>')
    .action(async id => console.log(JSON.stringify(await downloadAction(action, { id: parseId(id) }))));
  downloads.command('wait <id>').option('--timeout <ms>', 'Maximum wait', Number, 30000)
    .action(async (id, opts) => {
      const clientId = await getActiveClientId();
      let item: any;
      await waitFor(async () => {
        const items = await request('downloads.list', { id: parseId(id) }, clientId) as any[];
        item = items[0];
        if (!item || item.state === 'interrupted') throw new Error(item?.error || 'Download not found');
        return item.state === 'complete';
      }, opts.timeout);
      console.log(JSON.stringify(item, null, 2));
    });
  const windows = program.command('windows').description('Manage native browser windows; windows do not isolate cookies or profiles');
  const nativeWindow = async (action: string, params = {}) => {
    const clientId = await getActiveClientId();
    console.log(JSON.stringify(await request('windows.' + action, params, clientId), null, 2));
  };
  windows.command('list').action(() => nativeWindow('list'));
  windows.command('get <id>').action(id => nativeWindow('get', { windowId: parseId(id) }));
  windows.command('close <id>').action(id => nativeWindow('close', { windowId: parseId(id) }));
  for (const action of ['create', 'update']) {
    const window = windows.command(action === 'create' ? 'create [url]' : 'update <id>')
      .option('--width <pixels>', 'Window width', Number).option('--height <pixels>', 'Window height', Number)
      .option('--left <pixels>', 'Window left position', Number).option('--top <pixels>', 'Window top position', Number)
      .option('--focused', 'Focus this window')
      .addOption(new Option('--state <state>', 'Native window state').choices(['normal', 'minimized', 'maximized', 'fullscreen']));
    window.action((value, opts) => {
      for (const key of ['width', 'height', 'left', 'top']) {
        if (opts[key] !== undefined && (!Number.isInteger(opts[key]) || (['width', 'height'].includes(key) && opts[key] <= 0))) throw new Error('Window coordinates must be integers and dimensions must be positive');
      }
      return nativeWindow(action, { ...(action === 'create' ? { url: value } : { windowId: parseId(value) }), properties: opts });
    });
  }
}
