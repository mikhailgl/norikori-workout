import { el, preserveScroll } from './dom.js';
import { createHost } from './host.js';
import { App } from './mcpBridge.js';

export function renderUnsupportedWidget(container, _result, host) {
  let stopped = false;

  const renderView = () => {
    if (stopped) return;
    const isFs = host.getDisplayMode() === 'fullscreen';
    const errCard = el(
      'section',
      { className: `nk-card ${isFs ? 'nk-card-fs' : 'nk-pad'}` },
      isFs
        ? el(
            'header',
            { className: 'nk-fs-header' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-icon',
                'aria-label': 'Back to chat',
                onClick: () => host.exitFullscreen(),
              },
              '‹',
            ),
            el('h2', { className: 'nk-fs-title' }, 'NoriKori'),
          )
        : null,
      el(
        'div',
        { className: isFs ? 'nk-fs-main' : '' },
        el('p', { className: 'nk-muted', style: 'margin:0;' }, 'Unsupported NoriKori widget payload.'),
      ),
    );
    preserveScroll(container, () => container.replaceChildren(errCard));
  };

  const unsubMode = host.onDisplayModeChange(() => renderView());
  renderView();

  return () => {
    stopped = true;
    unsubMode();
  };
}

const activeCleanups = new WeakMap();

export function createWidgetDispatcher(routes) {
  function dispatchWidget(container, result, host, onTransition) {
    const prevCleanup = activeCleanups.get(container);
    if (typeof prevCleanup === 'function') {
      activeCleanups.delete(container);
      prevCleanup();
    }

    const transition =
      typeof onTransition === 'function'
        ? onTransition
        : (nextResult) => dispatchWidget(container, nextResult, host);

    const widgetKind = result?.widget;
    const renderer = routes[widgetKind] || renderUnsupportedWidget;
    let innerCleanup = null;
    preserveScroll(container, () => {
      innerCleanup = renderer(container, result, host, transition);
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (activeCleanups.get(container) === cleanup) {
        activeCleanups.delete(container);
      }
      if (typeof innerCleanup === 'function') {
        innerCleanup();
      }
    };

    activeCleanups.set(container, cleanup);
    return cleanup;
  }

  return dispatchWidget;
}

export function teardownWidget(container) {
  const prevCleanup = activeCleanups.get(container);
  if (typeof prevCleanup === 'function') {
    activeCleanups.delete(container);
    prevCleanup();
  }
}

function showConnectionError(root, message) {
  const statusEl = root?.querySelector?.('.widget-status');
  if (statusEl) {
    statusEl.textContent = message;
  } else if (root) {
    root.replaceChildren(
      el('section', { className: 'nk-card nk-pad' }, el('p', { className: 'nk-muted' }, message)),
    );
  }
}

export function mountWidgetRoutes(routes, { capabilities = {} } = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const root = document.querySelector('main');
  if (!root) return null;

  const dispatch = createWidgetDispatcher(routes);
  const app = new App(
    { name: 'NoriKori', version: '2.1.0' },
    { availableDisplayModes: ['inline', 'fullscreen'], ...capabilities },
  );
  const host = createHost(app);
  host.onStaleGeneration?.(()=>{
    teardownWidget(root);
    root.replaceChildren(el('section',{className:'nk-card nk-pad'},
      el('p',{role:'status'},'Workout records were cleared. Open a new workout card.')));
  });

  let initialized = false;

  const mountResult = (nextResult) => {
    host.observeResult?.(nextResult);
    dispatch(root, nextResult, host, mountResult);
  };

  app.ontoolresult = (result) => {
    if (initialized) {
      // Allow live host-pushed refreshes if a mounted widget opted in via host.onToolResult
      if (!result?.isError && result?.structuredContent) {
        try{host.observeGeneration?.(result.structuredContent);}
        catch{return;}
        host.emitToolResult?.(result.structuredContent);
      }
      return;
    }
    initialized = true;
    if (result?.isError) {
      showConnectionError(root, 'NoriKori could not load this widget.');
      return;
    }
    mountResult(result?.structuredContent ?? {});
  };

  app
    .connect()
    .then(() => {
      host.syncHostContext();
    })
    .catch(() => {
      showConnectionError(root, 'Unable to connect to NoriKori.');
    });

  return { app, host };
}
