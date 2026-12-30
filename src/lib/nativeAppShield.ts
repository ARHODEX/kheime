/**
 * Native App / PWA / Mini-App Lockdown Shield:
 * Prevents browser long-press image download popups, right-click inspection menus,
 * asset URL dragging leaks, and accidental web-style text selection across consumer views,
 * while preserving custom app context menus, form inputs, and internal card drag-to-playlist.
 */

let installed = false;

function isPrivilegedConsoleRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname || '';
  return (
    path.startsWith('/admin') ||
    path.startsWith('/manager') ||
    path.startsWith('/files')
  );
}

function isEditableOrSelectable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('.admin-shell, [data-native-exempt="true"]')) return true;
  if (target.closest('input, textarea, select, [contenteditable="true"], [data-selectable="true"], .select-text')) {
    return true;
  }
  return false;
}

function hardenMediaElement(el: Element): void {
  if (el.closest('.admin-shell, [data-native-exempt="true"]')) return;
  const tag = el.tagName;
  if (tag === 'IMG' || tag === 'A' || tag === 'SVG') {
    (el as HTMLElement).draggable = false;
    el.setAttribute('draggable', 'false');
  } else if (tag === 'VIDEO' || tag === 'AUDIO') {
    el.setAttribute('controlsList', 'nodownload noplaybackrate');
    if (tag === 'VIDEO') {
      (el as HTMLVideoElement).disablePictureInPicture = true;
      el.setAttribute('disablePictureInPicture', '');
    }
  }
}

function hardenSubtree(root: ParentNode): void {
  if (root instanceof Element) hardenMediaElement(root);
  const nodes = root.querySelectorAll('img, a, svg, video, audio');
  for (let i = 0; i < nodes.length; i++) {
    hardenMediaElement(nodes[i]!);
  }
}

function syncNativeModeClass(): void {
  if (typeof document === 'undefined') return;
  const shouldLock = !isPrivilegedConsoleRoute();
  document.documentElement.classList.toggle('kh-native-app', shouldLock);
}

export function installNativeAppShield(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return;
  installed = true;

  syncNativeModeClass();

  // Keep class synced across client-side SPA transitions.
  const origPush = window.history.pushState.bind(window.history);
  const origReplace = window.history.replaceState.bind(window.history);
  window.history.pushState = (...args) => {
    origPush(...args);
    syncNativeModeClass();
  };
  window.history.replaceState = (...args) => {
    origReplace(...args);
    syncNativeModeClass();
  };
  window.addEventListener('popstate', syncNativeModeClass);

  // 1. Suppress native browser context menu & mobile long-press popup cleanly.
  // Note: We intentionally do NOT call stopPropagation() so custom React onContextMenu
  // handlers (e.g. TrackTable options menu) continue working natively.
  document.addEventListener(
    'contextmenu',
    (event) => {
      if (isPrivilegedConsoleRoute()) return;
      if (isEditableOrSelectable(event.target)) return;
      event.preventDefault();
    },
    false,
  );

  // 2. Block dragging raw images, SVGs, links, or media elements to expose URLs.
  // Custom Khime track/playlist card drags remain functional on their container wrappers.
  document.addEventListener(
    'dragstart',
    (event) => {
      if (isPrivilegedConsoleRoute()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.admin-shell, [data-native-exempt="true"]')) return;
      if (
        target.tagName === 'IMG' ||
        target.tagName === 'PICTURE' ||
        target.tagName === 'SVG' ||
        target.tagName === 'VIDEO' ||
        target.tagName === 'AUDIO' ||
        target.tagName === 'A'
      ) {
        event.preventDefault();
        return;
      }
      if (target.getAttribute('draggable') === 'true') return;
    },
    true,
  );

  // 3. Prevent accidental text/icon selection highlighting on long-press outside inputs.
  document.addEventListener(
    'selectstart',
    (event) => {
      if (isPrivilegedConsoleRoute()) return;
      if (isEditableOrSelectable(event.target)) return;
      event.preventDefault();
    },
    true,
  );

  // 4. Block browser DevTools / View Source / Save Page shortcuts in consumer web app & PWA.
  window.addEventListener(
    'keydown',
    (event) => {
      if (isPrivilegedConsoleRoute()) return;
      const key = (event.key || '').toUpperCase();
      const mod = event.ctrlKey || event.metaKey;
      const isF12 = key === 'F12';
      const isDevToolsCombo = mod && event.shiftKey && (key === 'I' || key === 'J' || key === 'C');
      const isMacDevCombo = event.metaKey && event.altKey && (key === 'I' || key === 'J' || key === 'C');
      const isSourceOrSave = mod && !event.shiftKey && (key === 'U' || key === 'S');
      if (isF12 || isDevToolsCombo || isMacDevCombo || isSourceOrSave) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  // 5. Continuously harden dynamically mounted <img>, <a>, <video>, <audio> tags.
  hardenSubtree(document.body);
  const observer = new MutationObserver((mutations) => {
    if (isPrivilegedConsoleRoute()) return;
    for (const m of mutations) {
      for (let i = 0; i < m.addedNodes.length; i++) {
        const node = m.addedNodes[i];
        if (node instanceof Element) {
          hardenSubtree(node);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
