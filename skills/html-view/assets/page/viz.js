/* html-view figure host. Loaded after the generated KChart bundle; exposes HtmlViewViz only. */
(() => {
  'use strict';
  const K = globalThis.KChart;
  const mounted = new Set();
  const mountedRoots = new WeakMap();
  const usedPrefixes = new Set();
  const configs = new WeakMap();
  const embeddedThemes = new WeakMap();
  let prefixSequence = 0;
  let pending = Promise.resolve();
  const mediaOverrides = new WeakMap();
  const printEvents = new WeakSet();
  const docOf = (root) => root?.nodeType === 9 ? root : root?.ownerDocument || document;
  const rootElement = (root) => root?.nodeType === 9 ? root.documentElement : root;
  // 外壳把运行选项写成惰性的 JSON；缺失或损坏时退回默认，不让整页脚本中断。
  const configOf = (doc) => {
    if (!configs.has(doc)) {
      let config = {};
      try { config = JSON.parse(doc.querySelector('script[type="application/json"][data-htmlview="viz-config"]')?.textContent || '{}'); }
      catch { config = {}; }
      configs.set(doc, config && typeof config === 'object' && !Array.isArray(config) ? config : {});
    }
    return configs.get(doc);
  };
  // 自定义主题以 head 中的快照为准：浏览器和 CLI 读同一份数据，不依赖内联脚本参数。
  const themeOf = (doc) => {
    if (!embeddedThemes.has(doc)) {
      let theme = null;
      try { theme = JSON.parse(doc.querySelector('meta[name="htmlview:theme"]')?.getAttribute('content') || 'null'); }
      catch { theme = null; }
      embeddedThemes.set(doc, theme && typeof theme === 'object' && !Array.isArray(theme) ? theme : null);
    }
    return embeddedThemes.get(doc);
  };
  const languageOf = (doc) => configOf(doc).lang || doc.documentElement.lang || 'zh-CN';
  const isZh = (lang) => /^zh(?:-|$)/i.test(String(lang));
  const mediaOf = doc => mediaOverrides.get(doc) ?? (
    printEvents.has(doc) || doc.defaultView.matchMedia?.('print').matches ? 'print' : 'screen'
  );
  const errorText = (doc, message, invalid = false, lang = 'zh-CN') => {
    const zh = isZh(lang);
    return `${invalid ? (zh ? '图表声明无法解析。' : 'The chart declaration is invalid.') : (zh ? '图表重排失败。' : 'Chart layout failed.')} ${String(message)}`;
  };
  const reportError = (figure, error, invalid, lang) => {
    let alert = figure.querySelector(':scope > .viz-error');
    if (!alert) {
      alert = figure.ownerDocument.createElement('div');
      alert.className = 'viz-error';
      alert.setAttribute('role', 'alert');
      figure.append(alert);
    }
    alert.textContent = errorText(figure.ownerDocument, error?.message || error, invalid, lang);
  };
  const measureFor = (node) => {
    const doc = node.ownerDocument;
    const context = doc.createElement('canvas').getContext('2d');
    const style = doc.defaultView.getComputedStyle(node);
    return (text, size = 12, weight = 400, font = style.fontFamily || 'sans-serif') => {
      if (!context) return String(text).length * size * 0.6;
      context.font = `${weight} ${size}px ${font}`;
      return context.measureText(String(text)).width;
    };
  };
  const innerWidth = (body) => {
    const style = body.ownerDocument.defaultView.getComputedStyle(body);
    const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    return Math.max(1, Math.floor(body.clientWidth - padding));
  };
  const centerAnchor = (body, svg) => {
    const width = Number(svg.getAttribute('width'));
    const anchorAttribute = svg.getAttribute('data-kchart-anchor-x');
    const anchor = anchorAttribute == null ? NaN : Number(anchorAttribute);
    const overflow = Number.isFinite(width) && width > body.clientWidth;
    body.classList.toggle('viz-scroll', overflow);
    if (!overflow) { body.scrollLeft = 0; return; }
    if (!Number.isFinite(anchor)) return;
    const offset = svg.getBoundingClientRect().left - body.getBoundingClientRect().left + body.scrollLeft;
    body.scrollLeft = Math.max(0, Math.min(body.scrollWidth - body.clientWidth, offset + anchor - body.clientWidth / 2));
  };
  const copyText = async (doc, text) => {
    try {
      await doc.defaultView.navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = doc.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      doc.body.append(area);
      area.select();
      try { return doc.execCommand('copy'); } catch { return false; }
      finally { area.remove(); }
    }
  };
  // 复制按钮只显示图标，文字放在 aria-label 与 title；成功换对勾，失败换叉。
  const ICON = {
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    copied: '<path d="M20 6 9 17l-5-5"/>',
    failed: '<path d="M18 6 6 18M6 6l12 12"/>',
  };
  const setCopyState = (button, labels, state) => {
    button.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[state]}</svg>`;
    button.setAttribute('aria-label', labels[state]);
    button.title = labels[state];
    button.dataset.state = state;
  };
  const appendCopy = (caption, pre, lang) => {
    const doc = pre.ownerDocument;
    const button = doc.createElement('button');
    const labels = isZh(lang)
      ? { copy: '复制源码', copied: '已复制', failed: '复制失败' }
      : { copy: 'Copy source', copied: 'Copied', failed: 'Copy failed' };
    button.type = 'button';
    button.className = 'viz-copy';
    setCopyState(button, labels, 'copy');
    let timer;
    button.addEventListener('click', async () => {
      const ok = await copyText(doc, pre.textContent);
      setCopyState(button, labels, ok ? 'copied' : 'failed');
      clearTimeout(timer);
      timer = setTimeout(() => setCopyState(button, labels, 'copy'), 1600);
    });
    caption.append(button);
  };
  const readSpec = (pre, syntax) => {
    const source = pre.textContent || '';
    if (syntax === 'kchart') return { source, spec: JSON.parse(source), diagram: false };
    return { source, spec: null, diagram: true };
  };
  const mountSource = (pre) => {
    const doc = pre.ownerDocument;
    const syntax = pre.getAttribute('data-viz') || '';
    const figure = doc.createElement('figure');
    figure.classList.add('viz', 'viz-figure');
    for (const attr of [...pre.attributes]) {
      if (attr.name.toLowerCase().startsWith('on')) { pre.removeAttribute(attr.name); continue; }
      if (attr.name === 'data-viz') continue;
      if (attr.name === 'id') { figure.setAttribute('id', attr.value); pre.removeAttribute('id'); }
      else if (attr.name === 'class') for (const token of attr.value.split(/\s+/).filter(Boolean)) figure.classList.add(token);
      else figure.setAttribute(attr.name, attr.value);
    }
    const caption = doc.createElement('figcaption');
    caption.className = 'fig-title';
    const heading = doc.createElement('span');
    heading.className = 'fig-heading';
    const captionText = doc.createTextNode('');
    heading.append(captionText);
    const subtitle = doc.createElement('span');
    subtitle.className = 'fig-sub';
    const lang = languageOf(doc);
    caption.append(heading);
    if (configOf(doc).copy !== false) appendCopy(caption, pre, lang);
    figure.append(caption);
    const body = doc.createElement('div');
    body.className = 'fig-body viz-body';
    figure.append(body);
    pre.hidden = true;
    pre.replaceWith(figure);
    figure.append(pre);
    const basePrefix = String(figure.id || 'kchart').replace(/[^A-Za-z0-9_-]/g, '-') || 'kchart';
    let prefix = basePrefix;
    while (usedPrefixes.has(prefix)) prefix = `${basePrefix}-${++prefixSequence}`;
    usedPrefixes.add(prefix);
    const state = { figure, body, pre, prefix, width: 0, observer: null, detached: () => {}, pending: false, done: Promise.resolve() };
    const render = (force = false) => {
      state.pending = false;
      if (state.disposed) return;
      const rect = body.getBoundingClientRect();
      if (!rect.width || !body.clientWidth) return;
      const config = configOf(doc);
      const width = innerWidth(body);
      const inset = body.clientWidth - width;
      const media = mediaOf(doc);
      const screenScheme = doc.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
      const scheme = media === 'print' ? (config.printScheme ?? screenScheme) : screenScheme;
      const printTheme = media === 'print' ? config.printThemes?.[screenScheme] : undefined;
      const themeId = themeOf(doc) ?? printTheme ?? config.themes?.[scheme] ?? doc.documentElement.dataset.theme;
      if (!force && width === state.width && themeId === state.theme && media === state.media && body.querySelector('svg')) return;
      state.done = Promise.resolve().then(() => {
        if (state.disposed) return;
        const parsed = readSpec(pre, syntax);
        const theme = typeof K.theme === 'function' ? K.theme(themeId, { media }) : themeId;
        const renderOptions = { width, lang, theme, measure: measureFor(body), frame: false, prefix, assets: config.assets };
        const result = parsed.diagram
          ? K.diagram(parsed.source, { syntax, ...renderOptions })
          : K.render(parsed.spec, renderOptions);
        // Diagram warnings ride along with a rendered SVG; anything without severity "warning" blocks.
        const errors = (result?.diagnostics || []).filter((item) => item.severity !== 'warning').map((item) => item.message).join('; ');
        if (errors) throw new Error(errors);
        if (!result?.svg) throw new Error('KChart did not produce an SVG');
        const spec = parsed.spec;
        const title = !parsed.diagram ? spec.title : result.scene?.heading;
        captionText.data = title || (isZh(lang) ? '图表' : 'Chart');
        if (!parsed.diagram && spec.subtitle) {
          if (subtitle.textContent !== spec.subtitle) subtitle.textContent = spec.subtitle;
          if (subtitle.parentNode !== caption) caption.append(subtitle);
        } else subtitle.remove();
        const template = doc.createElement('template');
        template.innerHTML = result.svg;
        const svg = template.content.querySelector('svg');
        if (!svg) throw new Error('KChart did not produce an SVG');
        state.detached();
        state.detached = () => {};
        const svgWidth = Number(svg.getAttribute('width'));
        if (Number.isFinite(svgWidth) && svgWidth > 0) svg.style.width = `${svgWidth}px`;
        svg.style.maxWidth = 'none';
        svg.style.height = 'auto';
        svg.style.display = 'block';
        body.replaceChildren(svg);
        // 仅当排图要求超过本次请求时才记录最小卡宽；普通 SVG 会随容器填满，不能拿它锁定列宽。
        if (media === 'screen' && svgWidth > width && figure.parentElement?.matches('.grid[data-cols]')) {
          figure.style.setProperty('--viz-min-width', `${Math.ceil(svgWidth + inset)}px`);
        }
        body.style.overflowX = svgWidth > body.clientWidth ? 'auto' : '';
        centerAnchor(body, svg);
        figure.querySelector(':scope > .viz-error')?.remove();
        state.width = width;
        state.theme = themeId;
        state.media = media;
        if (!parsed.diagram && Array.isArray(spec.interaction) && spec.interaction.length > 0 && typeof K.attach === 'function') {
          state.detached = K.attach(svg, spec);
        }
        figure.querySelector(':scope > .fig-meta')?.remove();
        if (!parsed.diagram && (spec.source || spec.note)) {
          const meta = doc.createElement('div');
          meta.className = 'fig-meta';
          if (spec.source) { const source = doc.createElement('span'); source.className = 'fig-source'; source.textContent = `${isZh(lang) ? '来源：' : 'Source: '}${spec.source}`; meta.append(source); }
          if (spec.note) { const note = doc.createElement('span'); note.className = 'fig-note'; note.textContent = `${isZh(lang) ? '注：' : 'Note: '}${spec.note}`; meta.append(note); }
          figure.append(meta);
        }
      }).catch((error) => reportError(figure, error, true, lang));
      pending = Promise.all([pending.catch(() => {}), state.done]).then(() => undefined);
    };
    const schedule = () => {
      if (state.pending) return;
      state.pending = true;
      const win = doc.defaultView;
      (win.requestAnimationFrame || ((fn) => win.setTimeout(fn, 0)))(() => render());
    };
    state.render = render;
    state.schedule = schedule;
    const Resize = doc.defaultView.ResizeObserver;
    if (typeof Resize === 'function') { state.observer = new Resize(schedule); state.observer.observe(body); }
    return state;
  };
  const mount = (root = document) => {
    const doc = docOf(root);
    const host = rootElement(root);
    const existing = mountedRoots.get(host);
    if (existing) return existing.dispose;
    const figures = [];
    for (const pre of host.querySelectorAll?.('pre[data-viz]:not([hidden])') || []) figures.push(mountSource(pre));
    // 图组里的隐藏 pre 全部替换后才有最终列宽，避免按第一张图独占整行的宽度起排。
    for (const state of figures) state.render(true);
    const states = new Set(figures);
    const mountedRoot = { root: host, doc, states, dispose: null };
    mounted.add(mountedRoot);
    const scheduleAll = () => states.forEach((state) => {
      const win = doc.defaultView;
      (win.requestAnimationFrame || ((fn) => win.setTimeout(fn, 0)))(() => state.render(true));
    });
    const Mutation = doc.defaultView.MutationObserver;
    const attrObserver = typeof Mutation === 'function' ? new Mutation(scheduleAll) : null;
    attrObserver?.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme', 'class'] });
    if (doc.fonts?.ready) void ready();
    mountedRoot.dispose = () => {
      if (!mounted.has(mountedRoot)) return;
      mounted.delete(mountedRoot);
      mountedRoots.delete(host);
      attrObserver?.disconnect();
      for (const state of states) {
        state.disposed = true;
        state.observer?.disconnect();
        state.detached();
        usedPrefixes.delete(state.prefix);
      }
      states.clear();
    };
    mountedRoots.set(host, mountedRoot);
    return mountedRoot.dispose;
  };
  // 导出克隆的 SVG 不继承原节点的监听器或可用宽度；从声明重新挂载。
  const mountClones = (root, sourceRoot = docOf(root)) => {
    if (!mountedRoots.has(rootElement(sourceRoot)) || mountedRoots.has(root)) return mountedRoots.get(root)?.dispose;
    for (const pre of root.querySelectorAll('.viz-figure > pre[data-viz][hidden]')) {
      const figure = pre.parentNode;
      pre.hidden = false;
      figure.replaceWith(pre);
    }
    if (root.querySelector('pre[data-viz]:not([hidden])')) return mount(root);
  };
  const relayout = ({ media } = {}) => {
    if (media != null && media !== 'print' && media !== 'screen') throw new TypeError('media 必须为 screen 或 print');
    for (const item of mounted) {
      if (media) mediaOverrides.set(item.doc, media);
      for (const state of item.states) state.render(true);
    }
    return ready();
  };
  const ready = async () => {
    const items = [...mounted];
    await Promise.all(items.map(async (item) => {
      const requests = item.doc.fonts?.ready;
      await requests;
      if (!mounted.has(item)) return;
      const fontChanged = item.fonts !== requests;
      item.fonts = requests;
      for (const state of item.states) state.render(fontChanged);
      await Promise.all([...item.states].map(state => state.done));
    }));
    await pending;
  };
  globalThis.HtmlViewViz = Object.freeze({ ready, relayout, mountClones });
  if (!K || typeof document === 'undefined' || !document.documentElement) return;
  const start = () => mount(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else queueMicrotask(start);
  if (typeof globalThis.matchMedia === 'function') {
    globalThis.matchMedia('print').addEventListener?.('change', () => relayout());
    // 系统打印事件不与 CLI 的显式媒体设置争抢；每次系统打印开始/结束时重置。
    globalThis.addEventListener?.('beforeprint', () => {
      mediaOverrides.delete(document);
      printEvents.add(document);
      void relayout();
    });
    globalThis.addEventListener?.('afterprint', () => {
      mediaOverrides.delete(document);
      printEvents.delete(document);
      void relayout();
    });
  }
})();
