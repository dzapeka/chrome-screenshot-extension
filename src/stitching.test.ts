import { describe, it } from 'vitest';
import fc from 'fast-check';
import { computeStitchPlan, type DrawOp, type FixedRect } from './stitching.js';
import { computeScrollOffsets } from './utils.js';

function chunksFromOffsets(offsets: number[]) {
  return offsets.map((scrollY, index) => ({ index, scrollY, dataUrl: '' }));
}

function opOverlapsFixedDst(op: DrawOp, rect: FixedRect): boolean {
  const opRight = op.dstX + op.srcW;
  const opBottom = op.dstY + op.srcH;
  const rectRight = rect.left + rect.width;
  const rectBottom = rect.top + rect.height;
  return op.dstX < rectRight && opRight > rect.left && op.dstY < rectBottom && opBottom > rect.top;
}

const pageLayoutArb = fc
  .integer({ min: 100, max: 2000 })
  .chain((pageHeight) =>
    fc.integer({ min: 50, max: Math.min(500, pageHeight) }).chain((viewportHeight) =>
      fc
        .array(
          fc
            .record({
              top: fc.integer({ min: 0, max: viewportHeight - 1 }),
              left: fc.integer({ min: 0, max: 99 }),
              width: fc.integer({ min: 1, max: 100 }),
              height: fc.integer({ min: 1, max: viewportHeight }),
            })
            .filter((r) => r.top + r.height <= viewportHeight),
          { minLength: 1, maxLength: 5 },
        )
        .map((fixedRects) => ({ pageHeight, viewportHeight, fixedRects })),
    ),
  );

// Validates: Requirements 3.5
// Tag: Feature: chrome-screenshot-extension, Property 4: fixed-element deduplication in stitched image
describe('Property 4: fixed-element deduplication in stitched image', () => {
  it('each fixed rect is covered by exactly one draw op from chunk 0, and no other chunk op overlaps it', () => {
    fc.assert(
      fc.property(pageLayoutArb, ({ pageHeight, viewportHeight, fixedRects }) => {
        const chunks = chunksFromOffsets(computeScrollOffsets(pageHeight, viewportHeight));
        const ops = computeStitchPlan(chunks, pageHeight, viewportHeight, fixedRects);

        for (const rect of fixedRects) {
          const chunk0Ops = ops.filter((op) => op.sourceChunkIndex === 0 && opOverlapsFixedDst(op, rect));
          const otherOps = ops.filter((op) => op.sourceChunkIndex !== 0 && opOverlapsFixedDst(op, rect));
          if (chunk0Ops.length === 0 || otherOps.length > 0) return false;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it('fixed rect ops always reference sourceChunkIndex 0', () => {
    fc.assert(
      fc.property(pageLayoutArb, ({ pageHeight, viewportHeight, fixedRects }) => {
        const chunks = chunksFromOffsets(computeScrollOffsets(pageHeight, viewportHeight));
        const ops = computeStitchPlan(chunks, pageHeight, viewportHeight, fixedRects);

        for (const rect of fixedRects) {
          const fixedOps = ops.filter(
            (op) => op.dstX === rect.left && op.dstY === rect.top && op.srcW === rect.width && op.srcH === rect.height,
          );
          if (fixedOps.some((op) => op.sourceChunkIndex !== 0)) return false;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it('the number of fixed-rect ops equals the number of fixed rects (painted once each)', () => {
    fc.assert(
      fc.property(pageLayoutArb, ({ pageHeight, viewportHeight, fixedRects }) => {
        const chunks = chunksFromOffsets(computeScrollOffsets(pageHeight, viewportHeight));
        const ops = computeStitchPlan(chunks, pageHeight, viewportHeight, fixedRects);

        const fixedRectOps = ops.filter((op) =>
          fixedRects.some(
            (r) => op.dstX === r.left && op.dstY === r.top && op.srcW === r.width && op.srcH === r.height,
          ),
        );
        return fixedRectOps.length === fixedRects.length;
      }),
      { numRuns: 100 },
    );
  });
});
