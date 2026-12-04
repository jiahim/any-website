/**
 * Shared by the iframe and downloaded HTML. Keep this function self-contained:
 * the exporter serializes it so recovery also works outside the application.
 */
export function installGeneratedImageRecovery(
  doc: Document,
  recoveredSources = new Map<string, string>(),
): () => void {
  const placeholder = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#e5e7eb"/><g fill="none" stroke="#6b7280" stroke-width="8"><rect x="540" y="340" width="120" height="100" rx="8"/><path d="m548 428 32-36 24 24 20-20 28 32"/><circle cx="626" cy="366" r="8"/></g></svg>',
  );
  const originals = new WeakMap<HTMLImageElement, string>();
  const retried = new WeakSet<HTMLImageElement>();

  function replace(image: HTMLImageElement, source: string) {
    // Responsive sources and generated handlers must not override recovery.
    image.removeAttribute('onerror');
    image.removeAttribute('crossorigin');
    image.removeAttribute('srcset');
    image.closest('picture')?.querySelectorAll('source').forEach(node => node.removeAttribute('srcset'));
    image.alt = source === placeholder ? '图片暂时无法加载' : '示意配图';
    image.src = source;
  }

  function recover(image: HTMLImageElement) {
    const source = image.currentSrc || image.getAttribute('src') || '';
    if (!source || source.startsWith('data:')) return;
    const original = originals.get(image) || source;
    originals.set(image, original);
    let replacement = placeholder;
    if (!retried.has(image)) {
      try {
        const url = new URL(source, doc.baseURI);
        const size = url.pathname.match(/\/(\d+)\/(\d+)(?:\.(?:jpg|jpeg|webp))?$/);
        if (url.hostname === 'picsum.org' && url.protocol === 'https:' && size) {
          const width = Math.min(2000, Math.max(1, Number(size[1])));
          const height = Math.min(2000, Math.max(1, Number(size[2])));
          // A seed has a fallback collection when a subject has no matches.
          // If the seed URL itself failed, try the unfiltered collection once.
          const tag = url.searchParams.get('tag')?.trim().slice(0, 80);
          replacement = tag
            ? `https://picsum.org/seed/${encodeURIComponent(tag)}/${width}/${height}`
            : `https://picsum.org/${width}/${height}`;
          if (replacement === source) replacement = placeholder;
        }
      } catch { /* Invalid URLs go directly to the local placeholder. */ }
    }
    retried.add(image);
    recoveredSources.set(original, replacement);
    replace(image, replacement);
  }

  function scan() {
    doc.querySelectorAll('img').forEach(image => {
      const source = image.currentSrc || image.getAttribute('src') || '';
      if (!originals.has(image)) {
        originals.set(image, source);
        const recovered = recoveredSources.get(source);
        if (recovered && recovered !== source) {
          retried.add(image);
          replace(image, recovered);
        }
      }
      // An image may have failed before listeners were attached (including cache hits).
      if (image.complete && image.naturalWidth === 0) recover(image);
    });
  }

  const onError = (event: Event) => {
    const target = event.target as HTMLImageElement | null;
    if (target?.tagName === 'IMG') recover(target);
  };
  doc.addEventListener('error', onError, true);
  const observer = new MutationObserver(scan);
  observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
  scan();
  return () => {
    doc.removeEventListener('error', onError, true);
    observer.disconnect();
  };
}

export function addGeneratedImageRecovery(html: string): string {
  const script = `<script data-generated-image-recovery>(${installGeneratedImageRecovery.toString()})(document);</script>`;
  const end = html.search(/<\/body\s*>/i);
  return end < 0 ? html + script : html.slice(0, end) + script + html.slice(end);
}
