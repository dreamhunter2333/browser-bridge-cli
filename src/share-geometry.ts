type Dimensions = { width: number; height: number };
type Viewport = Dimensions & { deviceScaleFactor: number; revision: number };

export function readViewport(value: Viewport): Viewport {
  if (!value || ![value.width, value.height].every(v => Number.isInteger(v) && v > 0 && v <= 8192)
    || !Number.isFinite(value.deviceScaleFactor) || value.deviceScaleFactor < 0.1 || value.deviceScaleFactor > 2
    || value.width * value.deviceScaleFactor > 8192 || value.height * value.deviceScaleFactor > 8192
    || value.width * value.height * value.deviceScaleFactor ** 2 > 33554433
    || !Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error('Invalid viewer viewport');
  return { width: value.width, height: value.height, deviceScaleFactor: value.deviceScaleFactor, revision: value.revision };
}

export function frameLayout(frame: { layout?: Dimensions; metadata: { deviceWidth: number }; video: Dimensions }) {
  if (frame.layout) {
    const { width, height } = frame.layout;
    if (![width, height].every(v => Number.isSafeInteger(v) && v > 0)) throw new Error('Invalid source viewport');
    return { width, height };
  }
  // Extensions predating CSS layout metadata only report the capture width.
  const width = frame.metadata.deviceWidth;
  return { width, height: width * frame.video.height / frame.video.width };
}

export function pointerCoordinate(ratio: number, size: number) {
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) throw new Error('Invalid coordinates');
  return Math.min(ratio * size, Math.max(0, size - 1));
}
