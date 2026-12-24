const SVG_TAGS = new Set(['svg', 'circle', 'path', 'rect', 'line', 'g']);
const BOOLEAN_PROPS = new Set([
  'checked',
  'disabled',
  'hidden',
  'required',
  'readOnly',
  'multiple',
  'open',
  'selected',
]);

/**
 * Create an HTML or SVG element with attributes, event listeners, and children.
 */
export function el(tag, attrs = null, ...children) {
  const node = SVG_TAGS.has(tag)
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);

  const isAttrsObject =
    attrs !== null &&
    typeof attrs === 'object' &&
    !Array.isArray(attrs) &&
    !('nodeType' in attrs);
  const allChildren = isAttrsObject ? children : [attrs, ...children];
  let hasDeferredValue = false;
  let deferredValue;

  if (isAttrsObject) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null) continue;
      if (key === 'class' || key === 'className') {
        if (value) node.setAttribute('class', String(value));
      } else if (key === 'style') {
        if (typeof value === 'string') node.style.cssText = value;
        else if (typeof value === 'object') Object.assign(node.style, value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (BOOLEAN_PROPS.has(key)) {
        node[key] = Boolean(value);
      } else if (key === 'value') {
        hasDeferredValue = true;
        deferredValue = value;
      } else if (key === 'textContent') {
        node.textContent = String(value);
      } else if (key === 'htmlFor') {
        node.setAttribute('for', String(value));
      } else if (value === true) {
        node.setAttribute(key, '');
      } else if (value !== false) {
        node.setAttribute(key, String(value));
      }
    }
  }

  for (const child of allChildren.flat(Infinity)) {
    if (child === null || child === undefined || typeof child === 'boolean') continue;
    if (typeof child === 'object' && 'nodeType' in child) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }

  if (hasDeferredValue) {
    node.value = deferredValue;
  }

  return node;
}

/**
 * Escape text for safe HTML string interpolation.
 */
export function esc(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getScrollContainers(rootEl) {
  const scope = rootEl ?? (typeof document !== 'undefined' ? document : null);
  if (!scope) return [];
  const seen = new Set();
  const list = [];
  if (scope.nodeType === 1 && (scope.dataset?.scrollKey || scope.getAttribute?.('data-scroll-key'))) {
    seen.add(scope);
    list.push(scope);
  }
  if (typeof scope.querySelectorAll === 'function') {
    for (const node of scope.querySelectorAll('[data-scroll-key]')) {
      if (!seen.has(node)) {
        seen.add(node);
        list.push(node);
      }
    }
  }
  return list;
}

/**
 * Snapshot `[data-scroll-key]` scroll offsets and `window.scrollY`, invoke `fn`,
 * and restore all scroll offsets afterwards so DOM refreshes never jump to top.
 */
export function preserveScroll(rootEl, fn) {
  const saved = new Map();
  for (const node of getScrollContainers(rootEl)) {
    const key = node.dataset?.scrollKey ?? node.getAttribute?.('data-scroll-key');
    if (key) {
      saved.set(key, { scrollTop: node.scrollTop ?? 0, scrollLeft: node.scrollLeft ?? 0 });
    }
  }
  const hasWin = typeof window !== 'undefined';
  const winY = hasWin ? (window.scrollY ?? window.pageYOffset ?? 0) : 0;
  const winX = hasWin ? (window.scrollX ?? window.pageXOffset ?? 0) : 0;

  const restore = () => {
    for (const node of getScrollContainers(rootEl)) {
      const key = node.dataset?.scrollKey ?? node.getAttribute?.('data-scroll-key');
      const pos = key ? saved.get(key) : null;
      if (pos) {
        node.scrollTop = pos.scrollTop;
        if ('scrollLeft' in node) node.scrollLeft = pos.scrollLeft;
      }
    }
    if (hasWin && typeof window.scrollTo === 'function') {
      const curY = window.scrollY ?? window.pageYOffset ?? 0;
      const curX = window.scrollX ?? window.pageXOffset ?? 0;
      if (curY !== winY || curX !== winX) {
        window.scrollTo(winX, winY);
      }
    }
  };

  let isAsync = false;
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      isAsync = true;
      return result.finally(restore);
    }
    return result;
  } finally {
    if (!isAsync) restore();
  }
}

/**
 * Snapshot the active `[data-focus-key]` control and selection range inside `rootEl`,
 * invoke `fn`, and restore focus with `{ preventScroll: true }` after DOM updates.
 */
export function preserveFocus(rootEl, fn) {
  const scope = rootEl ?? (typeof document !== 'undefined' ? document : null);
  const doc = typeof document !== 'undefined' ? document : null;
  const active = doc?.activeElement ?? null;
  const isInside =
    Boolean(active) &&
    Boolean(scope) &&
    (scope === doc || typeof scope.contains !== 'function' || scope.contains(active));
  const focusKey = isInside
    ? (active.dataset?.focusKey ?? active.getAttribute?.('data-focus-key') ?? null)
    : null;
  let selStart = null;
  let selEnd = null;
  if (focusKey && active) {
    try {
      if (typeof active.selectionStart === 'number') selStart = active.selectionStart;
      if (typeof active.selectionEnd === 'number') selEnd = active.selectionEnd;
    } catch {
      // Input types such as date/number do not expose selection offsets.
    }
  }

  const restore = () => {
    if (!focusKey || !scope || typeof scope.querySelector !== 'function') return;
    const escaped = String(focusKey).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    const next = scope.querySelector(`[data-focus-key="${escaped}"]`);
    if (!next || next.disabled) return;
    next.focus?.({ preventScroll: true });
    if (selStart !== null && typeof next.setSelectionRange === 'function') {
      try {
        next.setSelectionRange(selStart, selEnd ?? selStart);
      } catch {
        // Ignore input types that do not support selection ranges.
      }
    }
  };

  let isAsync = false;
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      isAsync = true;
      return result.finally(restore);
    }
    return result;
  } finally {
    if (!isAsync) restore();
  }
}

function findActiveScroller(targetEl) {
  const docBody = typeof document !== 'undefined' ? document.body : null;
  const docRoot = typeof document !== 'undefined' ? document.documentElement : null;
  let cur = targetEl?.parentElement ?? targetEl?.parentNode ?? null;
  while (cur && cur !== docBody && cur !== docRoot) {
    const hasScrollKey = Boolean(cur.dataset?.scrollKey || cur.getAttribute?.('data-scroll-key'));
    const overflowY = typeof getComputedStyle === 'function' ? getComputedStyle(cur)?.overflowY : '';
    const isScrollableStyle = overflowY === 'auto' || overflowY === 'scroll';
    const hasDimensions =
      typeof cur.scrollHeight === 'number' &&
      typeof cur.clientHeight === 'number' &&
      cur.clientHeight > 0;
    const canScroll = hasDimensions ? cur.scrollHeight > cur.clientHeight : hasScrollKey;
    if ((hasScrollKey || isScrollableStyle) && canScroll && typeof cur.getBoundingClientRect === 'function') {
      return cur;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return null;
}

/**
 * Smoothly scroll downward ONLY when `targetEl` + `bottomPad` overflows the
 * bottom of the active scroll container (or viewport). Never snaps or scrolls up.
 */
export function nudgeDownIntoView(targetEl, bottomPad = 72) {
  if (!targetEl || typeof targetEl.getBoundingClientRect !== 'function') return;
  const elRect = targetEl.getBoundingClientRect();
  const scroller = findActiveScroller(targetEl);

  if (scroller) {
    const scRect = scroller.getBoundingClientRect();
    const overflow = elRect.bottom + bottomPad - scRect.bottom;
    if (overflow > 0) {
      if (typeof scroller.scrollBy === 'function') {
        scroller.scrollBy({ top: overflow, behavior: 'smooth' });
      } else {
        scroller.scrollTop = (scroller.scrollTop ?? 0) + overflow;
      }
    }
    return;
  }

  const viewportBottom =
    typeof window !== 'undefined'
      ? (window.innerHeight ?? (typeof document !== 'undefined' ? document.documentElement?.clientHeight : 0) ?? 0)
      : 0;
  if (viewportBottom > 0) {
    const overflow = elRect.bottom + bottomPad - viewportBottom;
    if (overflow > 0) {
      window?.scrollBy?.({ top: overflow, behavior: 'smooth' });
    }
  }
}

/**
 * Build an accessible inline 2-step confirmation bar for destructive actions
 * (`Confirm delete` + `Cancel`) so accidental taps on mobile never delete data.
 */
export function buildConfirmDeleteBar({
  message,
  confirmLabel = 'Confirm delete',
  cancelLabel = 'Cancel',
  busyLabel = 'Deleting…',
  busy = false,
  dataset = {},
  confirmDataset = {},
  cancelDataset = {},
  onConfirm,
  onCancel,
}) {
  return el(
    'div',
    {
      className: 'nk-banner nk-between nk-wrap',
      dataset: { noFs: '', ...dataset },
    },
    el('span', { className: 'nk-text-xs nk-strong' }, message),
    el(
      'div',
      { className: 'nk-row-sm nk-wrap' },
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-danger nk-btn-sm',
          disabled: busy,
          dataset: confirmDataset,
          onClick: onConfirm,
        },
        busy ? busyLabel : confirmLabel,
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-ghost nk-btn-sm',
          disabled: busy,
          dataset: cancelDataset,
          onClick: onCancel,
        },
        cancelLabel,
      ),
    ),
  );
}
