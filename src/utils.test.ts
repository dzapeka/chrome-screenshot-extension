import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { generateFilename, computeScrollOffsets, isRestrictedUrl } from './utils.js';

describe('computeScrollOffsets', () => {
  it('returns a single offset when page fits in one viewport', () => {
    expect(computeScrollOffsets(800, 800)).toEqual([0]);
  });

  it('returns correct offsets for an exact multiple', () => {
    expect(computeScrollOffsets(900, 300)).toEqual([0, 300, 600]);
  });

  it('last offset is pageHeight - viewportHeight to avoid overshooting', () => {
    const offsets = computeScrollOffsets(1000, 300);
    expect(offsets[offsets.length - 1]).toBe(700);
  });

  it('covers every pixel row exactly once for a simple case', () => {
    const pageHeight = 500;
    const viewportHeight = 200;
    const offsets = computeScrollOffsets(pageHeight, viewportHeight);
    const covered = new Array<number>(pageHeight).fill(0);
    for (let i = 0; i < offsets.length; i++) {
      const scrollY = offsets[i]!;
      const end = i < offsets.length - 1 ? offsets[i + 1]! : pageHeight;
      for (let row = scrollY; row < end; row++) covered[row]!++;
    }
    expect(covered.every((c) => c === 1)).toBe(true);
  });
});

describe('generateFilename', () => {
  it('returns the correct format for a known date', () => {
    expect(generateFilename(new Date(2024, 0, 15, 14, 30, 0))).toBe('screenshot-2024-01-15-14-30-00.png');
  });

  it('zero-pads single-digit fields', () => {
    expect(generateFilename(new Date(2024, 1, 5, 9, 3, 7))).toBe('screenshot-2024-02-05-09-03-07.png');
  });

  it('handles end-of-year date', () => {
    expect(generateFilename(new Date(2023, 11, 31, 23, 59, 59))).toBe('screenshot-2023-12-31-23-59-59.png');
  });

  it('always ends with .png', () => {
    expect(generateFilename(new Date(2024, 5, 1, 0, 0, 0))).toMatch(/\.png$/);
  });
});

// Validates: Requirements 3.3, 3.4
// Tag: Feature: chrome-screenshot-extension, Property 2: full-page scroll positions cover the entire page
describe('Property 2: full-page scroll positions cover the entire page', () => {
  it('every pixel row 0..pageHeight-1 is covered by exactly one chunk', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10000 }).chain((pageHeight) =>
          fc.tuple(fc.constant(pageHeight), fc.integer({ min: 1, max: pageHeight })),
        ),
        ([pageHeight, viewportHeight]) => {
          const offsets = computeScrollOffsets(pageHeight, viewportHeight);
          const covered = new Array<number>(pageHeight).fill(0);
          for (let i = 0; i < offsets.length; i++) {
            const scrollY = offsets[i]!;
            const end = i < offsets.length - 1 ? offsets[i + 1]! : pageHeight;
            for (let row = scrollY; row < end; row++) covered[row]!++;
          }
          return covered.every((c) => c === 1);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// Validates: Requirements 4.3
// Tag: Feature: chrome-screenshot-extension, Property 3: filename format invariant
describe('Property 3: filename format invariant', () => {
  it('matches /^screenshot-\\d{4}-\\d{2}-\\d{2}-\\d{2}-\\d{2}-\\d{2}\\.png$/ for any valid Date', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date(0), max: new Date(9999, 11, 31, 23, 59, 59) }),
        (date) => {
          expect(generateFilename(date)).toMatch(
            /^screenshot-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.png$/,
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('isRestrictedUrl', () => {
  it('returns true for chrome:// URLs', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('chrome://newtab')).toBe(true);
  });

  it('returns true for chrome-extension:// URLs', () => {
    expect(isRestrictedUrl('chrome-extension://abcdefg/popup.html')).toBe(true);
  });

  it('returns false for https:// URLs', () => {
    expect(isRestrictedUrl('https://example.com')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isRestrictedUrl('')).toBe(false);
  });
});
