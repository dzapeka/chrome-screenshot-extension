// Content Script — injected on demand via chrome.scripting.executeScript (task 6)
// NOT declared in manifest content_scripts.
// Cannot use ES module imports — utility logic is inlined below.

/**
 * Computes the list of scroll positions needed to cover every pixel row of a page exactly once.
 * Inlined from src/utils.js because content scripts cannot use ES module imports.
 *
 * @param {number} pageHeight - Total page height in pixels
 * @param {number} viewportHeight - Viewport height in pixels
 * @returns {number[]} Ordered list of scroll Y positions
 */
function computeScrollOffsets(pageHeight, viewportHeight) {
  const offsets = [];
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
 * Collects bounding rects of all fixed-position elements on the page.
 * Used by the stitching step to avoid duplicating fixed UI (headers, banners, etc.).
 *
 * @returns {Array<{top: number, left: number, width: number, height: number}>}
 */
function getFixedElementRects() {
  const rects = [];
  const all = document.querySelectorAll('*');
  for (const el of all) {
    const style = window.getComputedStyle(el);
    if (style.position === 'fixed') {
      const r = el.getBoundingClientRect();
      rects.push({ top: r.top, left: r.left, width: r.width, height: r.height });
    }
  }
  return rects;
}

/**
 * Sends a message to the background service worker and waits for a response.
 *
 * @param {object} message
 * @returns {Promise<any>}
 */
function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

/**
 * Main scroll-and-chunk routine.
 * Scrolls the page section by section, notifying the background worker at each position,
 * then sends a STITCH message with fixed-element metadata when all chunks are done.
 */
async function captureFullPage() {
  const pageHeight = document.body.scrollHeight;
  const viewportHeight = window.innerHeight;

  const offsets = computeScrollOffsets(pageHeight, viewportHeight);
  const total = offsets.length;

  for (let i = 0; i < offsets.length; i++) {
    const scrollY = offsets[i];

    // Scroll to the target position and wait for the browser to render.
    window.scrollTo({ top: scrollY, behavior: 'instant' });
    // Wait for scroll to settle and page to render (lazy images, etc.)
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Notify background that the viewport is ready for capture.
    // Wait for NEXT acknowledgement before proceeding to the next position.
    await sendMessage({
      type: 'CHUNK_READY',
      index: i,
      total,
      scrollY,
      viewportHeight,
      pageHeight,
    });
  }

  // All chunks captured — send stitching metadata including fixed-element rects.
  const fixedRects = getFixedElementRects();
  await sendMessage({
    type: 'STITCH',
    total,
    pageHeight,
    viewportHeight,
    fixedRects,
  });
}

// Kick off the capture flow.
captureFullPage().catch((err) => {
  console.error('[content.js] captureFullPage failed:', err);
});
