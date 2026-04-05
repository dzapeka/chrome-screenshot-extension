// Content Script — injected on demand via chrome.scripting.executeScript
// NOT declared in manifest content_scripts.

function computeScrollOffsets(pageHeight, viewportHeight) {
  const offsets = [];
  let scrollY = 0;
  while (scrollY + viewportHeight < pageHeight) {
    offsets.push(scrollY);
    scrollY += viewportHeight;
  }
  const lastOffset = pageHeight - viewportHeight;
  if (offsets.length === 0 || offsets[offsets.length - 1] !== lastOffset) {
    offsets.push(lastOffset);
  }
  return offsets;
}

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

async function captureFullPage() {
  const pageHeight = document.body.scrollHeight;
  const viewportHeight = window.innerHeight;
  const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

  // --- Hide scrollbars and fixed elements before capture ---
  const style = document.createElement('style');
  style.id = '__screenshot_ext_style__';
  style.textContent = `
    ::-webkit-scrollbar { display: none !important; }
    * { scrollbar-width: none !important; }
  `;
  document.head.appendChild(style);

  // Hide fixed/sticky elements — they will be captured only from the first chunk
  /** @type {Array<{el: HTMLElement, visibility: string}>} */
  const fixedElements = [];
  for (const el of document.querySelectorAll('*')) {
    const pos = window.getComputedStyle(el).position;
    if (pos === 'fixed' || pos === 'sticky') {
      fixedElements.push({ el: /** @type {HTMLElement} */ (el), visibility: el.style.visibility });
    }
  }

  // Scroll to top first
  window.scrollTo({ top: 0, behavior: 'instant' });
  await new Promise((r) => setTimeout(r, 150));

  const offsets = computeScrollOffsets(pageHeight, viewportHeight);
  const total = offsets.length;

  for (let i = 0; i < offsets.length; i++) {
    const scrollY = offsets[i];

    // For chunks after the first: hide fixed elements so they don't appear again
    if (i === 1) {
      for (const { el } of fixedElements) {
        el.style.visibility = 'hidden';
      }
    }

    window.scrollTo({ top: scrollY, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 200));

    await sendMessage({
      type: 'CHUNK_READY',
      index: i,
      total,
      scrollY,
      viewportHeight,
      pageHeight,
    });
  }

  // --- Restore fixed elements and scrollbars ---
  for (const { el, visibility } of fixedElements) {
    el.style.visibility = visibility;
  }
  const injectedStyle = document.getElementById('__screenshot_ext_style__');
  if (injectedStyle) injectedStyle.remove();

  // Scroll back to top
  window.scrollTo({ top: 0, behavior: 'instant' });

  await sendMessage({
    type: 'STITCH',
    total,
    pageHeight,
    viewportHeight,
    scrollbarWidth,
  });
}

captureFullPage().catch((err) => {
  console.error('[content.js] captureFullPage failed:', err);
});
