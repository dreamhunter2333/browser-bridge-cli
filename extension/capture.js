async function videoMessage(message) {
  let timer;
  try {
    return await Promise.race([
      chrome.runtime.sendMessage({ target: 'video', ...message }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('WebCodecs encoder timed out')), 5000); }),
    ]);
  } finally { clearTimeout(timer); }
}

let creatingVideo;
async function ensureVideo() {
  if (!chrome.offscreen) throw new Error('WebCodecs requires the offscreen extension API');
  if (!creatingVideo) creatingVideo = (async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('video.html')] });
    if (!contexts.length) await chrome.offscreen.createDocument({ url: 'video.html', reasons: ['BLOBS'], justification: 'Encode tab image blobs with WebCodecs for low-bandwidth sharing' });
  })().finally(() => { creatingVideo = null; });
  await creatingVideo;
  if (!(await videoMessage({ operation: 'probe' }))?.supported) throw new Error('WebCodecs VP8 encoder is unavailable');
}

function validateViewport(viewport) {
  if (viewport == null) return;
  const { width, height, deviceScaleFactor: dpr, revision } = viewport;
  if (![width, height].every(v => Number.isInteger(v) && v > 0 && v <= 8192)
    || !Number.isFinite(dpr) || dpr < 0.1 || dpr > 2
    || width * dpr > 8192 || height * dpr > 8192 || width * height * dpr ** 2 > 33554433
    || !Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid viewer viewport');
}

function storeCaptureFrame(lease, data, metadata) {
  if (lease.layoutDirty) return;
  if (lease.viewport && metadata && (Math.abs(metadata.deviceWidth - lease.dipWidth) > 1
    || Math.abs(metadata.deviceHeight - lease.dipHeight) > 1)) return;
  lease.frame = {
    sequence: ++lease.sequence, data, viewportRevision: lease.viewport?.revision,
    metadata: metadata ?? { deviceWidth: lease.layout.width, deviceHeight: lease.layout.height },
  };
}

async function readLayout(tabId) {
  // Include any scrollbar gutters in the pointer coordinate space.
  const { result } = await cdpSend(tabId, 'Runtime.evaluate', {
    expression: '({width:innerWidth,height:innerHeight})', returnByValue: true,
  });
  const { width, height } = result.value;
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Invalid source viewport');
  return { width, height };
}

async function snapshot(tabId, lease) {
  const { data } = await cdpSend(tabId, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  storeCaptureFrame(lease, data);
}

async function startCapture(tabId, lease, viewport, zoom) {
  validateViewport(viewport);
  if (lease.capture) {
    lease.capture = false;
    await cdpSend(tabId, 'Page.stopScreencast');
  } else {
    await ensureAttached(tabId);
    await cdpSend(tabId, 'Page.enable');
    await ensureVideo();
  }
  lease.frame = null;
  lease.lastImage = null;
  lease.encodedGeometry = null;
  lease.sequence = 0;
  if (viewport) {
    lease.viewport = viewport;
    // CDP takes integer device-independent pixels. Chrome applies page zoom afterwards.
    const dimension = css => Math.max(1, Math.round(css * zoom));
    lease.dipWidth = dimension(viewport.width);
    lease.dipHeight = dimension(viewport.height);
    await cdpSend(tabId, 'Emulation.setDeviceMetricsOverride', {
      width: lease.dipWidth, height: lease.dipHeight,
      deviceScaleFactor: viewport.deviceScaleFactor / zoom, mobile: false,
    });
  } else if (lease.viewport) {
    await cdpSend(tabId, 'Emulation.clearDeviceMetricsOverride');
    lease.viewport = null;
  }
  lease.zoom = zoom;
  lease.layoutDirty = false;
  lease.capture = true;
  lease.captureId = (lease.captureId ?? 0) + 1;
  lease.layout = await readLayout(tabId);
  lease.outputSize = viewport ? {
    width: Math.max(1, Math.round(viewport.width * viewport.deviceScaleFactor)),
    height: Math.max(1, Math.round(viewport.height * viewport.deviceScaleFactor)),
  } : undefined;
  const { width: maxWidth, height: maxHeight } = lease.outputSize ?? { width: 1920, height: 1080 };
  await cdpSend(tabId, 'Page.startScreencast', { format: 'png', maxWidth, maxHeight, everyNthFrame: 1 });
  await snapshot(tabId, lease);
  if (await chrome.tabs.getZoom(tabId) !== zoom) lease.layoutDirty = true;
}

async function captureFrames(params, lease) {
  const { tabId } = params;
  if (params.stop) {
    await videoMessage({ operation: 'close', id: lease.id });
    return { stopped: true };
  }
  if (params.start || params.resize) {
    await startCapture(tabId, lease, params.viewport, await chrome.tabs.getZoom(tabId));
    return { video: true, adaptive: true };
  }
  if (!attached.has(tabId)) throw new Error('Shared tab debugger disconnected');
  if (params.idle) return { frame: null };
  if (lease.layoutDirty) {
    lease.checkingLayout = true;
    lease.layoutDirty = false;
    const zoom = await chrome.tabs.getZoom(tabId);
    const layout = await readLayout(tabId);
    lease.checkingLayout = false;
    if (zoom !== lease.zoom || layout.width !== lease.layout.width || layout.height !== lease.layout.height) {
      await startCapture(tabId, lease, lease.viewport, zoom);
    } else {
      await snapshot(tabId, lease);
    }
  }
  const frame = lease.frame;
  if (!frame || lease.layoutDirty || (frame.sequence === params.since && !params.keyFrame && lease.encodedGeometry)) return { frame: null };
  const { sequence, metadata, viewportRevision } = frame;
  const { layout, captureId } = lease;
  const geometry = layout.width + ':' + layout.height;
  const keyFrame = !!params.keyFrame || lease.encodedGeometry !== geometry;
  if (!keyFrame && lease.lastImage === frame.data) return { frame: null };
  try {
    const video = await videoMessage({ operation: 'encode', id: lease.id, data: frame.data,
      keyFrame, outputSize: lease.outputSize, layout });
    if (!video || video.error) throw new Error(video?.error || 'Encoder unavailable');
    if (lease.layoutDirty || lease.captureId !== captureId) {
      lease.encodedGeometry = null;
      return { frame: null };
    }
    if (video.unchanged) return { frame: null };
    lease.lastImage = frame.data;
    lease.encodedGeometry = geometry;
    // Browser controls can crop the captured height without changing innerHeight.
    const { sourceAspect, ...encoded } = video;
    const visible = !lease.viewport && sourceAspect
      ? { width: layout.width, height: Math.max(1, Math.min(layout.height, Math.round(layout.width * sourceAspect))) }
      : layout;
    return { frame: { sequence, metadata, layout: visible, captureId, video: encoded, viewportRevision } };
  } catch (error) {
    await videoMessage({ operation: 'close', id: lease.id }).catch(() => {});
    return { frame: null, error: String(error) };
  }
}
