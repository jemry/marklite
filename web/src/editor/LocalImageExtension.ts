import Image from '@tiptap/extension-image';
import { isNative } from '../bridge';
import { isSafeLocalImagePath } from '../utils/security';

const browserImageDataUrls = new Map<string, string>();

export function registerBrowserImagePreview(relPath: string, dataUrl: string): void {
  browserImageDataUrls.set(relPath, dataUrl);
}

export function resolveImageDisplaySrc(rawSrc: string, activeDocDir: string | null): string {
  if (!rawSrc) return '';
  if (/^(https?:|data:|blob:|marklite:)/i.test(rawSrc)) {
    return rawSrc;
  }

  if (!isNative()) {
    return browserImageDataUrls.get(rawSrc) || rawSrc;
  }

  const draftMatch = rawSrc.match(/^(?:\.\/)?\.draft-assets\/([^/?#]+)$/);
  if (draftMatch) {
    const filename = draftMatch[1];
    if (isSafeLocalImagePath(filename)) {
      return `marklite://draft-asset/${encodeURIComponent(filename)}`;
    }
    return rawSrc;
  }

  if (activeDocDir) {
    const abs = rawSrc.startsWith('/')
      ? rawSrc
      : `${activeDocDir.replace(/\/+$/, '')}/${rawSrc.replace(/^\.\//, '')}`;
    if (isSafeLocalImagePath(abs)) {
      return `marklite://local-file?path=${encodeURIComponent(abs)}`;
    }
  } else if (rawSrc.startsWith('/') && isSafeLocalImagePath(rawSrc)) {
    return `marklite://local-file?path=${encodeURIComponent(rawSrc)}`;
  }

  return rawSrc;
}

export function extractAndRewriteDraftImages(markdown: string): {
  rewrittenMarkdown: string;
  draftFilenames: string[];
} {
  const filenames = new Set<string>();
  const rewrittenMarkdown = markdown.replace(
    /(\.\/)?\.draft-assets\/([A-Za-z0-9._\-]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif))/gi,
    (_full, _dotSlash, name: string) => {
      filenames.add(name);
      return `./assets/${name}`;
    }
  );
  return {
    rewrittenMarkdown,
    draftFilenames: Array.from(filenames)
  };
}

export function createLocalAwareImageExtension(getActiveDocDir: () => string | null) {
  return Image.extend({
    addNodeView() {
      return ({ node }) => {
        const img = document.createElement('img');
        const applyAttrs = (attrs: Record<string, unknown>) => {
          const rawSrc = String(attrs.src || '');
          img.setAttribute('data-raw-src', rawSrc);
          img.src = resolveImageDisplaySrc(rawSrc, getActiveDocDir());
          if (attrs.alt) img.alt = String(attrs.alt);
          else img.removeAttribute('alt');
          if (attrs.title) img.title = String(attrs.title);
          else img.removeAttribute('title');
        };

        applyAttrs(node.attrs as Record<string, unknown>);

        return {
          dom: img,
          update: (updatedNode) => {
            if (updatedNode.type !== node.type) return false;
            applyAttrs(updatedNode.attrs as Record<string, unknown>);
            return true;
          }
        };
      };
    }
  });
}
