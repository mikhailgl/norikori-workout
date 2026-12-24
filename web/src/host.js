import { applyDocumentTheme } from './mcpBridge.js';

export const NON_FULLSCREEN_SELECTOR =
  'button, input, select, textarea, a, label, summary, .nk-drag-handle, [data-no-fs]';

const TAP_SLOP_PX = 8;
const VALID_PLATFORMS = new Set(['mobile', 'web', 'desktop']);

function setCssVar(style, name, value) {
  if (!style) return;
  if (typeof style.setProperty === 'function') {
    style.setProperty(name, value);
  } else {
    style[name] = value;
  }
}

function removeCssVar(style, name) {
  if (!style) return;
  if (typeof style.removeProperty === 'function') {
    style.removeProperty(name);
  } else {
    delete style[name];
  }
}

function formatInsetPx(raw) {
  if (raw === null || raw === undefined || raw === '') return '0px';
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return '0px';
  return `${num}px`;
}

function getPointCoords(event) {
  if (!event) return null;
  const point = event.touches?.[0] || event.changedTouches?.[0] || event;
  if (
    typeof point.clientX === 'number' &&
    typeof point.clientY === 'number' &&
    Number.isFinite(point.clientX) &&
    Number.isFinite(point.clientY)
  ) {
    return { x: point.clientX, y: point.clientY };
  }
  return null;
}

const INTERACTIVE_TAGS = new Set([
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'A',
  'LABEL',
  'SUMMARY',
]);

function matchesFallback(node) {
  if (!node) return false;
  if (typeof node.matches === 'function') {
    return node.matches(NON_FULLSCREEN_SELECTOR);
  }
  if (INTERACTIVE_TAGS.has(String(node.tagName || '').toUpperCase())) {
    return true;
  }
  if (node.classList?.contains?.('nk-drag-handle')) return true;
  if (typeof node.className === 'string' && node.className.split(/\s+/).includes('nk-drag-handle')) {
    return true;
  }
  if (node.hasAttribute?.('data-no-fs') || node.dataset?.noFs !== undefined) {
    return true;
  }
  return false;
}

/**
 * Return true if tapping `target` should expand the inline card to fullscreen.
 * Interactive controls, drag handles, and `[data-no-fs]` regions are ignored.
 */
export function shouldOpenFullscreen(target) {
  if (!target) return false;
  const start = target.nodeType === 3 ? (target.parentElement ?? target.parentNode) : target;
  if (!start) return false;
  if (typeof start.closest === 'function') {
    return !start.closest(NON_FULLSCREEN_SELECTOR);
  }
  let cur = start;
  while (cur) {
    if (matchesFallback(cur)) return false;
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return true;
}

/**
 * Create the MCP Apps host bridge for tool calls, display mode, theme,
 * model context updates, chat messages, and persisted widget state.
 */
export function createHost(app) {
  let displayMode = app?.getHostContext?.()?.displayMode || 'inline';
  let fallbackState = {};
  const modeListeners = new Set();
  const toolResultListeners = new Set();

  const writeDisplayModeAttr = (mode) => {
    if (typeof document !== 'undefined' && document.documentElement?.dataset) {
      document.documentElement.dataset.displayMode = mode;
    }
  };

  const applyTheme = (theme) => {
    if (theme && typeof document !== 'undefined') {
      applyDocumentTheme(theme);
    }
  };

  const setDisplayMode = (nextMode) => {
    const mode = nextMode || 'inline';
    writeDisplayModeAttr(mode);
    if (mode !== displayMode) {
      const prev = displayMode;
      displayMode = mode;
      for (const listener of [...modeListeners]) {
        listener(mode, prev);
      }
    }
  };

  const syncHostContext = (ctx = app?.getHostContext?.()) => {
    if (!ctx) return;
    if (ctx.theme) applyTheme(ctx.theme);
    if (ctx.displayMode) setDisplayMode(ctx.displayMode);

    if (typeof document === 'undefined' || !document.documentElement) return;
    const rootEl = document.documentElement;
    const rootStyle = rootEl.style;

    if ('safeAreaInsets' in ctx) {
      const insets = ctx.safeAreaInsets && typeof ctx.safeAreaInsets === 'object' ? ctx.safeAreaInsets : {};
      setCssVar(rootStyle, '--nk-safe-top', formatInsetPx(insets.top));
      setCssVar(rootStyle, '--nk-safe-right', formatInsetPx(insets.right));
      setCssVar(rootStyle, '--nk-safe-bottom', formatInsetPx(insets.bottom));
      setCssVar(rootStyle, '--nk-safe-left', formatInsetPx(insets.left));
    }

    if ('containerDimensions' in ctx) {
      const dims = ctx.containerDimensions;
      const rawMaxHeight =
        dims && typeof dims === 'object'
          ? (dims.maxHeight !== undefined && dims.maxHeight !== null ? dims.maxHeight : dims.height)
          : null;
      const maxHeightNum =
        rawMaxHeight === null || rawMaxHeight === undefined || rawMaxHeight === '' ? NaN : Number(rawMaxHeight);
      if (Number.isFinite(maxHeightNum) && maxHeightNum > 0) {
        setCssVar(rootStyle, '--nk-host-max-height', `${Math.floor(maxHeightNum)}px`);
      } else {
        removeCssVar(rootStyle, '--nk-host-max-height');
      }
    }

    if (rootEl.dataset) {
      const rawPlatform = typeof ctx.platform === 'string' ? ctx.platform.toLowerCase() : '';
      if (VALID_PLATFORMS.has(rawPlatform)) {
        rootEl.dataset.platform = rawPlatform;
      } else if (ctx.deviceCapabilities?.touch === true && ctx.deviceCapabilities?.hover === false) {
        rootEl.dataset.platform = 'mobile';
      }
    }
  };

  writeDisplayModeAttr(displayMode);
  syncHostContext(app?.getHostContext?.());

  if (app) {
    const prevHandler = app.onhostcontextchanged;
    app.onhostcontextchanged = (ctx) => {
      prevHandler?.(ctx);
      syncHostContext(ctx);
    };
  }

  async function requestDisplayModeSafe(targetMode) {
    if (displayMode === targetMode) return displayMode;
    const available = app?.getHostContext?.()?.availableDisplayModes;
    if (Array.isArray(available) && !available.includes(targetMode)) {
      return displayMode;
    }
    if (typeof app?.requestDisplayMode !== 'function') {
      return displayMode;
    }
    try {
      const result = await app.requestDisplayMode({ mode: targetMode });
      const actual = result?.mode || targetMode;
      setDisplayMode(actual);
      return actual;
    } catch {
      return displayMode;
    }
  }

  const requestFullscreen = () => requestDisplayModeSafe('fullscreen');
  const exitFullscreen = () => requestDisplayModeSafe('inline');

  const onKeyDown = (event) => {
    if (
      event?.key === 'Escape' &&
      !event.defaultPrevented &&
      !event.isComposing &&
      displayMode === 'fullscreen'
    ) {
      void exitFullscreen();
    }
  };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', onKeyDown);
  }

  const planRevisions=new Map(), savedRevisions=new Map(), draftRevisions=new Map();
  let activeDraftId=null,generation=null,staleGeneration=false;
  const GENERATION_WRITES=new Set(['show_workout_template','save_workout_plan','update_workout_plan','delete_workout_plan','show_workout_session','start_workout_plan',
    'sync_workout_draft','update_workout_draft_set','discard_workout_draft','save_workout_session','update_saved_workout','delete_workout','clear_workout_records']);
  let staleListener=()=>{};
  function markStale(){
    if(staleGeneration)return;
    staleGeneration=true;fallbackState={};planRevisions.clear();savedRevisions.clear();draftRevisions.clear();
    staleListener();
  }
  function observeGeneration(payload){
    if(!payload)return;
    const incoming=payload.generation??payload.draft?.generation??payload.draft_conflict?.existing?.generation;
    if(Number.isInteger(incoming)&&incoming>=0){
      if(generation!==null&&generation!==incoming){
        markStale();throw new Error('Workout records were cleared. Open a new workout card.');
      }
      generation=incoming;
    }
  }
  function observeResult(payload,name){
    if(!payload)return;
    observeGeneration(payload);
    if(payload.widget==='workout-plans'){
      for(const row of payload.records??[])planRevisions.set(row.id,row.revision);
      if(payload.active_draft){activeDraftId=payload.active_draft.id;draftRevisions.set(activeDraftId,payload.active_draft.revision);}
      else activeDraftId=null;
    }
    if(payload.draft_conflict?.existing)observeResult(payload.draft_conflict.existing);
    if(payload.draft)observeResult(payload.draft);
    if(payload.widget==='workout-session'&&payload.record_id){
      if(payload.finished_at){if(Number.isInteger(payload.revision))savedRevisions.set(payload.record_id,payload.revision);}
      else {activeDraftId=payload.record_id;draftRevisions.set(activeDraftId,payload.revision);}
    }
    if(['save_workout_plan','update_workout_plan'].includes(name))planRevisions.set(payload.id,payload.revision);
    if(['save_workout_session','update_saved_workout'].includes(name)){savedRevisions.set(payload.id,payload.revision);if(name==='save_workout_session')activeDraftId=null;}
  }
  function reviewedRevision(map,id){
    const revision=map.get(id);
    if(!Number.isInteger(revision)||revision<0)throw new Error('Reopen this record before editing.');
    return revision;
  }

  async function call(name, args = {}) {
    if (!app || typeof app.callServerTool !== 'function') {
      throw new Error('NoriKori is not connected.');
    }
    if(staleGeneration)throw new Error('Workout records were cleared. Open a new workout card.');
    let checked={...args};
    if(GENERATION_WRITES.has(name)){
      if(generation===null)throw new Error('Open a reviewed workout card before making changes.');
      checked.expected_generation=generation;
    }
    if(['update_workout_plan','delete_workout_plan'].includes(name))checked.expected_revision=reviewedRevision(planRevisions,args.plan_id);
    if(['update_saved_workout','delete_workout'].includes(name))checked.expected_revision=reviewedRevision(savedRevisions,args.workout_id);
    if(name==='discard_workout_draft')checked.expected_revision=reviewedRevision(draftRevisions,args.draft_id);
    if(name==='start_workout_plan'&&args.replace_existing){
      checked.expected_draft_id=activeDraftId;
      checked.expected_draft_revision=reviewedRevision(draftRevisions,activeDraftId);
    }
    const result = await app.callServerTool({ name, arguments: checked });
    if (result?.isError || !result?.structuredContent) {
      const textMsg = result?.content?.find?.((item) => item?.type === 'text' && item.text)?.text;
      if(textMsg?.includes("Workout records were cleared."))markStale();
      const err = new Error(textMsg || 'NoriKori could not confirm the request. Try again.');
      err.result = result;
      throw err;
    }
    observeResult(result.structuredContent,name);
    return result.structuredContent;
  }

  function getDisplayMode() {
    return displayMode;
  }

  function onDisplayModeChange(cb) {
    if (typeof cb !== 'function') return () => {};
    modeListeners.add(cb);
    return () => modeListeners.delete(cb);
  }

  function onToolResult(cb) {
    if (typeof cb !== 'function') return () => {};
    toolResultListeners.add(cb);
    return () => toolResultListeners.delete(cb);
  }

  function emitToolResult(payload) {
    for (const listener of [...toolResultListeners]) {
      listener(payload);
    }
  }

  function registerTool(name, config, handler) {
    if (!app || typeof app.registerTool !== 'function') {
      return () => {};
    }
    try {
      const handle = app.registerTool(name, config, handler);
      return () => {
        try {
          handle?.remove?.();
        } catch {
          // Ignore teardown errors when host is disconnected.
        }
      };
    } catch {
      return () => {};
    }
  }

  async function pushModelContext(text, structuredContent) {
    if ((!text && !structuredContent) || typeof app?.updateModelContext !== 'function') {
      return null;
    }
    const params = {};
    if (text) params.content = [{ type: 'text', text: String(text) }];
    if (structuredContent) params.structuredContent = structuredContent;
    try {
      return await app.updateModelContext(params);
    } catch {
      return null;
    }
  }

  async function sendMessage(text) {
    if (!text || typeof app?.sendMessage !== 'function') {
      return { isError: true };
    }
    return app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: String(text) }],
    });
  }

  function getWidgetState() {
    return fallbackState; // Frame-memory only; account data is not cached in a host-provided persistent store.
  }

  function setWidgetState(next) {
    const current = getWidgetState() ?? {};
    const resolved = typeof next === 'function' ? next(current) : next;
    fallbackState = resolved ?? {};
    return fallbackState;
  }

  function bindTapToFullscreen(cardEl) {
    if (!cardEl || typeof cardEl.addEventListener !== 'function') {
      return () => {};
    }
    let downPos = null;
    let movedPastSlop = false;
    let resetTimer = null;

    const clearResetTimer = () => {
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const scheduleReset = () => {
      clearResetTimer();
      resetTimer = setTimeout(() => {
        resetTimer = null;
        downPos = null;
        movedPastSlop = false;
      }, 350);
      resetTimer.unref?.();
    };

    const onDown = (event) => {
      if (event?.button != null && event.button !== 0) return;
      clearResetTimer();
      downPos = getPointCoords(event);
      movedPastSlop = false;
    };

    const onMove = (event) => {
      if (!downPos || movedPastSlop) return;
      const coords = getPointCoords(event);
      if (!coords) return;
      if (Math.hypot(coords.x - downPos.x, coords.y - downPos.y) > TAP_SLOP_PX) {
        movedPastSlop = true;
      }
    };

    const onScroll = () => {
      if (downPos) movedPastSlop = true;
    };

    const onEnd = () => {
      if (downPos || movedPastSlop) scheduleReset();
    };

    const onCancel = () => {
      scheduleReset();
    };

    const onClick = (event) => {
      clearResetTimer();
      const wasDragged = movedPastSlop;
      const startPos = downPos;
      downPos = null;
      movedPastSlop = false;

      if (wasDragged) return;
      if (startPos) {
        const clickCoords = getPointCoords(event);
        if (clickCoords && Math.hypot(clickCoords.x - startPos.x, clickCoords.y - startPos.y) > TAP_SLOP_PX) {
          return;
        }
      }
      if (displayMode === 'fullscreen') return;
      const selected = typeof window !== 'undefined' ? window.getSelection?.()?.toString?.() : '';
      if (selected) return;
      if (!shouldOpenFullscreen(event?.target)) return;
      void requestFullscreen();
    };

    cardEl.addEventListener('pointerdown', onDown, { passive: true });
    cardEl.addEventListener('pointermove', onMove, { passive: true });
    cardEl.addEventListener('pointerup', onEnd, { passive: true });
    cardEl.addEventListener('pointercancel', onCancel, { passive: true });
    cardEl.addEventListener('touchstart', onDown, { passive: true });
    cardEl.addEventListener('touchmove', onMove, { passive: true });
    cardEl.addEventListener('touchend', onEnd, { passive: true });
    cardEl.addEventListener('touchcancel', onCancel, { passive: true });
    cardEl.addEventListener('scroll', onScroll, true);
    cardEl.addEventListener('click', onClick);

    const hasWinScroll = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
    if (hasWinScroll) {
      window.addEventListener('scroll', onScroll, true);
    }

    return () => {
      clearResetTimer();
      cardEl.removeEventListener('pointerdown', onDown);
      cardEl.removeEventListener('pointermove', onMove);
      cardEl.removeEventListener('pointerup', onEnd);
      cardEl.removeEventListener('pointercancel', onCancel);
      cardEl.removeEventListener('touchstart', onDown);
      cardEl.removeEventListener('touchmove', onMove);
      cardEl.removeEventListener('touchend', onEnd);
      cardEl.removeEventListener('touchcancel', onCancel);
      cardEl.removeEventListener('scroll', onScroll, true);
      cardEl.removeEventListener('click', onClick);
      if (hasWinScroll && typeof window.removeEventListener === 'function') {
        window.removeEventListener('scroll', onScroll, true);
      }
    };
  }

  function destroy() {
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('keydown', onKeyDown);
    }
    modeListeners.clear();
    toolResultListeners.clear();
  }

  return {
    call,
    observeResult,
    observeGeneration,
    onStaleGeneration:fn=>{staleListener=fn;},
    requestFullscreen,
    exitFullscreen,
    getDisplayMode,
    onDisplayModeChange,
    onToolResult,
    emitToolResult,
    registerTool,
    pushModelContext,
    sendMessage,
    getWidgetState,
    setWidgetState,
    bindTapToFullscreen,
    syncHostContext,
    destroy,
  };
}
