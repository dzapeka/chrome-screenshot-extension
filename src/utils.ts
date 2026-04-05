/**
 * Computes the list of scroll positions needed to cover every pixel row of a page exactly once.
 *
 * Each chunk covers rows [scrollY, scrollY + viewportHeight - 1], except the last chunk
 * which is anchored at pageHeight - viewportHeight to avoid overshooting.
 */
export function computeScrollOffsets(pageHeight: number, viewportHeight: number): number[] {
  const offsets: number[] = [];
  let scrollY = 0;

  while (scrollY + viewportHeight < pageHeight) {
    offsets.push(scrollY);
    scrollY += viewportHeight;
  }

  // Last chunk: anchor to pageHeight - viewportHeight to avoid going past the end.
  // Only add if it's not already the last offset pushed (exact-multiple case).
  const lastOffset = pageHeight - viewportHeight;
  if (offsets.length === 0 || offsets[offsets.length - 1] !== lastOffset) {
    offsets.push(lastOffset);
  }

  return offsets;
}

/**
 * Checks whether a URL is restricted (chrome:// or chrome-extension://).
 * Screenshots are not available on these pages.
 */
export function isRestrictedUrl(url: string): boolean {
  return url.startsWith('chrome://') || url.startsWith('chrome-extension://');
}

/**
 * Generates a screenshot filename based on the given date.
 * Format: screenshot-YYYY-MM-DD-HH-mm-ss.png
 */
export function generateFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');

  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());

  return `screenshot-${year}-${month}-${day}-${hours}-${minutes}-${seconds}.png`;
}
