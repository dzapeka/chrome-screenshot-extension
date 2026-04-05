import { computeScrollOffsets } from './utils.js';

export interface Chunk {
  index: number;
  scrollY: number;
  dataUrl: string;
}

export interface FixedRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface DrawOp {
  sourceChunkIndex: number;
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  dstX: number;
  dstY: number;
}

interface Strip {
  y: number;
  h: number;
}

/**
 * Returns the Y-intervals within [0, chunkHeight) that are NOT covered
 * by any fixed rect's canvas destination rows.
 */
function nonFixedStrips(chunkHeight: number, fixedRects: FixedRect[], scrollY: number): Strip[] {
  const covered = fixedRects
    .map((r) => ({
      start: Math.max(0, r.top - scrollY),
      end: Math.min(chunkHeight, r.top + r.height - scrollY),
    }))
    .filter((r) => r.start < r.end)
    .sort((a, b) => a.start - b.start);

  const strips: Strip[] = [];
  let cursor = 0;

  for (const { start, end } of covered) {
    if (cursor < start) {
      strips.push({ y: cursor, h: start - cursor });
    }
    cursor = Math.max(cursor, end);
  }

  if (cursor < chunkHeight) {
    strips.push({ y: cursor, h: chunkHeight - cursor });
  }

  return strips;
}

/**
 * Computes a paint plan — an ordered list of draw operations describing how to
 * composite chunk images into a final full-page image, with fixed-element
 * deduplication: each fixed rect is painted exactly once (from chunk 0).
 *
 * Pure function — no browser APIs required.
 */
export function computeStitchPlan(
  chunks: Chunk[],
  pageHeight: number,
  viewportHeight: number,
  fixedRects: FixedRect[],
): DrawOp[] {
  const sorted = [...chunks].sort((a, b) => a.index - b.index);
  const offsets = computeScrollOffsets(pageHeight, viewportHeight);
  const ops: DrawOp[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const scrollY = offsets[i] ?? 0;
    const nextScrollY = i < offsets.length - 1 ? (offsets[i + 1] ?? pageHeight) : pageHeight;
    const chunkHeight = nextScrollY - scrollY;

    if (i === 0) {
      for (const strip of nonFixedStrips(chunkHeight, fixedRects, 0)) {
        ops.push({
          sourceChunkIndex: 0,
          srcX: 0,
          srcY: strip.y,
          srcW: viewportHeight,
          srcH: strip.h,
          dstX: 0,
          dstY: scrollY + strip.y,
        });
      }
      for (const rect of fixedRects) {
        ops.push({
          sourceChunkIndex: 0,
          srcX: rect.left,
          srcY: rect.top,
          srcW: rect.width,
          srcH: rect.height,
          dstX: rect.left,
          dstY: rect.top,
        });
      }
    } else {
      for (const strip of nonFixedStrips(chunkHeight, fixedRects, scrollY)) {
        ops.push({
          sourceChunkIndex: i,
          srcX: 0,
          srcY: strip.y,
          srcW: viewportHeight,
          srcH: strip.h,
          dstX: 0,
          dstY: scrollY + strip.y,
        });
      }
    }
  }

  return ops;
}
