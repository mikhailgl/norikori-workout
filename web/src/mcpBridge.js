/**
 * Zero-dependency, wire-compatible MCP Apps (protocol 2026-01-26) postMessage
 * JSON-RPC 2.0 client bridge. Replaces the heavy @modelcontextprotocol/ext-apps
 * dependency graph (zod, jose, @modelcontextprotocol/client, eventsource) in
 * browser widget iframes while preserving full protocol compatibility.
 */

export const LATEST_PROTOCOL_VERSION = '2026-01-26';

export function getDocumentTheme() {
  if (typeof document === 'undefined' || !document.documentElement) return 'light';
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return document.documentElement.classList?.contains?.('dark') ? 'dark' : 'light';
}

export function applyDocumentTheme(theme) {
  if (!theme || typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.setAttribute?.('data-theme', theme);
  if (root.style) {
    root.style.colorScheme = theme;
  }
}

export function applyHostStyleVariables(variables, root = typeof document !== 'undefined' ? document.documentElement : null) {
  if (!variables || !root?.style) return;
  for (const [key, value] of Object.entries(variables)) {
    if (value !== undefined) {
      root.style.setProperty?.(key, value);
    }
  }
}

export function applyHostFonts(cssText) {
  if (!cssText || typeof document === 'undefined' || !document.head) return;
  if (document.getElementById?.('__mcp-host-fonts')) return;
  const style = document.createElement('style');
  style.id = '__mcp-host-fonts';
  style.textContent = cssText;
  document.head.appendChild(style);
}

const EVENT_METHOD_MAP = {
  toolinput: 'ui/notifications/tool-input',
  toolinputpartial: 'ui/notifications/tool-input-partial',
  toolresult: 'ui/notifications/tool-result',
  toolcancelled: 'ui/notifications/tool-cancelled',
  hostcontextchanged: 'ui/notifications/host-context-changed',
};

const METHOD_TO_EVENT = Object.fromEntries(
  Object.entries(EVENT_METHOD_MAP).map(([eventName, method]) => [method, eventName]),
);

function createWindowTransport(target = typeof window !== 'undefined' ? window.parent : null, expectedSource = target) {
  let listener = null;
  const transport = {
    onmessage: null,
    onclose: null,
    onerror: null,
    async start() {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
      listener = (event) => {
        if (expectedSource && event?.source && event.source !== expectedSource) return;
        const msg = event?.data;
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
        transport.onmessage?.(msg);
      };
      window.addEventListener('message', listener);
    },
    async send(message) {
      if (target && typeof target.postMessage === 'function') {
        target.postMessage(message, '*');
      }
    },
    async close() {
      if (listener && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('message', listener);
      }
      listener = null;
      transport.onclose?.();
    },
  };
  return transport;
}

export class App {
  constructor(appInfo, appCapabilities = {}, options = { autoResize: true }) {
    this._appInfo = appInfo || { name: 'NoriKori', version: '2.0.0' };
    this._appCapabilities = { ...(appCapabilities || {}) };
    this.options = { autoResize: true, ...(options || {}) };
    this._hostCapabilities = undefined;
    this._hostInfo = undefined;
    this._hostContext = undefined;
    this._initializedSent = false;
    this._transport = null;
    this._nextId = 1;
    this._pending = new Map();
    this._eventSlots = new Map();
    this._registeredTools = Object.create(null);
    this._onteardown = undefined;
    this._stopResize = null;
  }

  _ensureSlot(name) {
    let slot = this._eventSlots.get(name);
    if (!slot) {
      slot = { onHandler: undefined, listeners: [] };
      this._eventSlots.set(name, slot);
    }
    return slot;
  }

  _dispatchEvent(name, params) {
    const slot = this._eventSlots.get(name);
    if (!slot) return;
    slot.onHandler?.(params);
    for (const fn of [...slot.listeners]) {
      fn(params);
    }
  }

  addEventListener(name, fn) {
    if (typeof fn !== 'function') return;
    this._ensureSlot(name).listeners.push(fn);
  }

  removeEventListener(name, fn) {
    const slot = this._eventSlots.get(name);
    if (!slot) return;
    const idx = slot.listeners.indexOf(fn);
    if (idx !== -1) slot.listeners.splice(idx, 1);
  }

  get ontoolinput() {
    return this._eventSlots.get('toolinput')?.onHandler;
  }
  set ontoolinput(fn) {
    this._ensureSlot('toolinput').onHandler = fn;
  }

  get ontoolinputpartial() {
    return this._eventSlots.get('toolinputpartial')?.onHandler;
  }
  set ontoolinputpartial(fn) {
    this._ensureSlot('toolinputpartial').onHandler = fn;
  }

  get ontoolresult() {
    return this._eventSlots.get('toolresult')?.onHandler;
  }
  set ontoolresult(fn) {
    this._ensureSlot('toolresult').onHandler = fn;
  }

  get ontoolcancelled() {
    return this._eventSlots.get('toolcancelled')?.onHandler;
  }
  set ontoolcancelled(fn) {
    this._ensureSlot('toolcancelled').onHandler = fn;
  }

  get onhostcontextchanged() {
    return this._eventSlots.get('hostcontextchanged')?.onHandler;
  }
  set onhostcontextchanged(fn) {
    this._ensureSlot('hostcontextchanged').onHandler = fn;
  }

  get onteardown() {
    return this._onteardown;
  }
  set onteardown(fn) {
    this._onteardown = fn;
  }

  getHostCapabilities() {
    return this._hostCapabilities;
  }

  getHostVersion() {
    return this._hostInfo;
  }

  getHostContext() {
    return this._hostContext;
  }

  registerAppCapabilities(extra = {}) {
    if (this._transport) {
      throw new Error('Cannot register capabilities after transport is established');
    }
    this._appCapabilities = {
      ...this._appCapabilities,
      ...extra,
      ...(extra.experimental !== undefined
        ? { experimental: { ...this._appCapabilities.experimental, ...extra.experimental } }
        : {}),
      ...(extra.tools !== undefined ? { tools: { ...this._appCapabilities.tools, ...extra.tools } } : {}),
    };
  }

  registerTool(name, config = {}, handler) {
    if (!name || typeof handler !== 'function') {
      throw new Error('registerTool requires a tool name and handler function');
    }
    if (this._registeredTools[name]) {
      throw new Error(`Tool ${name} is already registered`);
    }
    const notifyChanged = () => {
      if (this._initializedSent && this._appCapabilities.tools?.listChanged) {
        void this.sendToolListChanged();
      }
    };
    const entry = {
      title: config.title,
      description: config.description,
      inputSchema: config.inputSchema || { type: 'object', properties: {} },
      annotations: config.annotations,
      _meta: config._meta,
      enabled: true,
      handler,
      enable() {
        this.enabled = true;
        notifyChanged();
      },
      disable() {
        this.enabled = false;
        notifyChanged();
      },
      update(patch) {
        Object.assign(this, patch);
        notifyChanged();
      },
      remove: () => {
        if (this._registeredTools[name] !== entry) return;
        delete this._registeredTools[name];
        notifyChanged();
      },
    };
    this._registeredTools[name] = entry;
    if (!this._appCapabilities.tools && !this._transport) {
      this.registerAppCapabilities({ tools: { listChanged: true } });
    }
    notifyChanged();
    return entry;
  }

  async _sendRaw(message) {
    if (!this._transport) {
      throw new Error('MCP Apps transport is not connected.');
    }
    await this._transport.send(message);
  }

  async notification(payload) {
    await this._sendRaw({
      jsonrpc: '2.0',
      method: payload.method,
      ...(payload.params !== undefined ? { params: payload.params } : {}),
    });
  }

  request(payload, options = {}) {
    const id = this._nextId++;
    const timeoutMs = Number.isFinite(options?.timeout) && options.timeout > 0 ? options.timeout : 60000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`MCP Apps request timed out (${payload.method})`));
      }, timeoutMs);
      timer.unref?.();

      this._pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this._sendRaw({
        jsonrpc: '2.0',
        id,
        method: payload.method,
        ...(payload.params !== undefined ? { params: payload.params } : {}),
      }).catch((err) => {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(err);
      });
    });
  }

  async _handleIncomingMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    // JSON-RPC response to our outbound request
    if (msg.id !== undefined && msg.method === undefined) {
      const waiter = this._pending.get(msg.id);
      if (!waiter) return;
      this._pending.delete(msg.id);
      if (msg.error) {
        const err = new Error(msg.error?.message || 'MCP Apps request failed');
        err.code = msg.error?.code;
        err.data = msg.error?.data;
        waiter.reject(err);
      } else {
        waiter.resolve(msg.result);
      }
      return;
    }

    // JSON-RPC notification from host (no id)
    if (msg.id === undefined && typeof msg.method === 'string') {
      const eventName = METHOD_TO_EVENT[msg.method];
      if (!eventName) return;
      const params = msg.params ?? {};
      if (eventName === 'hostcontextchanged') {
        this._hostContext = { ...(this._hostContext || {}), ...params };
      }
      this._dispatchEvent(eventName, params);
      return;
    }

    // JSON-RPC request from host (has id and method)
    if (msg.id !== undefined && typeof msg.method === 'string') {
      const replyResult = (result) =>
        this._sendRaw({ jsonrpc: '2.0', id: msg.id, result }).catch(() => {});
      const replyError = (code, message) =>
        this._sendRaw({ jsonrpc: '2.0', id: msg.id, error: { code, message } }).catch(() => {});

      try {
        if (msg.method === 'ping') {
          await replyResult({});
          return;
        }
        if (msg.method === 'ui/resource-teardown') {
          const out = this._onteardown ? await this._onteardown(msg.params ?? {}) : {};
          await replyResult(out ?? {});
          return;
        }
        if (msg.method === 'tools/list') {
          const tools = Object.entries(this._registeredTools)
            .filter(([, def]) => def.enabled)
            .map(([name, def]) => ({
              name,
              ...(def.title ? { title: def.title } : {}),
              ...(def.description ? { description: def.description } : {}),
              inputSchema: def.inputSchema || { type: 'object', properties: {} },
              ...(def.annotations ? { annotations: def.annotations } : {}),
              ...(def._meta ? { _meta: def._meta } : {}),
            }));
          await replyResult({ tools });
          return;
        }
        if (msg.method === 'tools/call') {
          const toolName = msg.params?.name;
          const entry = toolName ? this._registeredTools[toolName] : null;
          if (!entry || !entry.enabled) {
            await replyError(-32601, `Tool ${String(toolName || '')} not found`);
            return;
          }
          const result = await entry.handler(msg.params?.arguments ?? {});
          await replyResult(result ?? { content: [] });
          return;
        }
        await replyError(-32601, `Method not found: ${msg.method}`);
      } catch (err) {
        await replyError(-32603, err?.message || 'Internal error');
      }
    }
  }

  async sendToolListChanged(params = {}) {
    await this.notification({ method: 'notifications/tools/list_changed', params });
  }

  async callServerTool(params, options) {
    if (typeof params === 'string') {
      throw new Error(`callServerTool() expects an object ({ name, arguments }), received "${params}".`);
    }
    return this.request({ method: 'tools/call', params }, options);
  }

  async sendMessage(params, options) {
    return this.request({ method: 'ui/message', params }, options);
  }

  async updateModelContext(params, options) {
    return this.request({ method: 'ui/update-model-context', params }, options);
  }

  async openLink(params, options) {
    return this.request({ method: 'ui/open-link', params }, options);
  }

  async requestDisplayMode(params, options) {
    return this.request({ method: 'ui/request-display-mode', params }, options);
  }

  async sendSizeChanged(params) {
    await this.notification({ method: 'ui/notifications/size-changed', params });
  }

  setupSizeChangedNotifications() {
    if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined' || typeof requestAnimationFrame === 'undefined') {
      return () => {};
    }
    let scheduled = false;
    let lastWidth = 0;
    let lastHeight = 0;
    const measure = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const rootEl = document.documentElement;
        if (!rootEl) return;
        const prevHeight = rootEl.style.height;
        rootEl.style.height = 'max-content';
        const height = Math.ceil(rootEl.getBoundingClientRect().height);
        rootEl.style.height = prevHeight;
        const width = Math.ceil(typeof window !== 'undefined' ? window.innerWidth : rootEl.clientWidth);
        if (width !== lastWidth || height !== lastHeight) {
          lastWidth = width;
          lastHeight = height;
          void this.sendSizeChanged({ width, height }).catch(() => {});
        }
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (document.documentElement) observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
    return () => observer.disconnect();
  }

  async connect(transport = createWindowTransport(), options) {
    if (this._transport) {
      throw new Error('App is already connected. Call close() before connecting again.');
    }
    this._initializedSent = false;
    this._transport = transport;
    transport.onmessage = (msg) => {
      void this._handleIncomingMessage(msg);
    };
    try {
      await transport.start?.();
      const initResult = await this.request(
        {
          method: 'ui/initialize',
          params: {
            appCapabilities: this._appCapabilities,
            appInfo: this._appInfo,
            protocolVersion: LATEST_PROTOCOL_VERSION,
          },
        },
        options,
      );
      if (!initResult || typeof initResult !== 'object') {
        throw new Error('Invalid ui/initialize result');
      }
      this._hostCapabilities = initResult.hostCapabilities;
      this._hostInfo = initResult.hostInfo;
      this._hostContext = initResult.hostContext;
      await this.notification({ method: 'ui/notifications/initialized', params: {} });
      this._initializedSent = true;
      if (this.options.autoResize) {
        this._stopResize = this.setupSizeChangedNotifications();
      }
      return initResult;
    } catch (err) {
      await this.close();
      throw err;
    }
  }

  async close() {
    this._stopResize?.();
    this._stopResize = null;
    const transport = this._transport;
    this._transport = null;
    this._initializedSent = false;
    for (const waiter of this._pending.values()) {
      waiter.reject(new Error('MCP Apps connection closed'));
    }
    this._pending.clear();
    if (transport) {
      transport.onmessage = null;
      await transport.close?.();
    }
  }
}
