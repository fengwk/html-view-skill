import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { findBrowser, launchBrowser } from '../src/shared/browser.mjs';
import { readAsset } from '../src/shared/assets.mjs';
import { renderShell } from '../src/shared/shell.mjs';
import { getTheme } from '../src/shared/themes.mjs';
import { buildDoc } from '../src/artifacts/doc/index.mjs';
import { renderCheck } from '../src/shared/render-audit.mjs';

const chrome = findBrowser();
const waitFor = (page, expression, label) => page.evaluate(`new Promise((resolve, reject) => {
  const start = performance.now();
  const poll = () => {
    try { if (${expression}) { resolve(true); return; } }
    catch (error) { reject(error); return; }
    if (performance.now() - start > 5000) { reject(new Error('等待超时：${label}')); return; }
    requestAnimationFrame(poll);
  };
  poll();
})`);

// 意图：真实 Chrome 验证 KChart 异步图题编号/交叉引用，并覆盖评论 UI、键盘操作与导出协议。
test('doc runtime renders a KChart figure and supports numbered xrefs and exported comments', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-browser-'));
  const file = join(dir, 'document.html');
  const title = '虚构服务访问量比较';
  const selected = '选择这段虚构文字作为审阅锚点';
  const source = JSON.stringify({
    chart: 'bar', title, data: [{ name: '甲', count: 3 }, { name: '乙', count: 5 }],
    encode: { category: 'name', value: 'count' },
  });
  const content = `\n<header class="doc-head"><h1>虚构服务说明</h1></header>\n<div class="doc-body"><section><h2 id="sec-overview">服务概览</h2><p id="review-quote">${selected}。这句话用于检查选区恢复。</p><p>比较结果见 <a class="xref" href="#fig-traffic"></a>。</p><pre data-viz="kchart" id="fig-traffic">${source}</pre></section></div>\n`;
  const html = renderShell({
    kind: 'doc', lang: 'zh-CN', title: '虚构服务说明', theme: 'claude',
    attrs: { 'data-layout': 'article', 'data-doc-width': '100%' }, meta: { 'doc:type': 'doc', 'doc:id': 'browser-fixture' },
    before: '<a class="skip" href="#main">跳到正文</a><div class="page"><aside class="side"><div class="side-title">目录</div><nav class="toc" id="toc"></nav></aside><main class="main" id="main"><details class="toc-mobile" id="toc-mobile"><summary>目录</summary></details>',
    after: '</main></div>', content,
    styles: [readAsset('page/doc.css')],
    scripts: [readAsset('vendor/prism.js'), readAsset('page/doc.js')],
  });
  writeFileSync(file, html, 'utf8');

  let browser;
  let page;
  try {
    browser = await launchBrowser({ chromePath: chrome });
    page = await browser.newPage();
    await page.setViewport({ width: 1500, height: 1000 });
    await page.goto(pathToFileURL(file).href);
    await page.evaluate('HtmlViewViz.ready()');
    await waitFor(page, `document.querySelector('#fig-traffic .fig-title')?.textContent.includes(${JSON.stringify(title)})`, '真实图形图题');
    await waitFor(page, `document.querySelector('a.xref')?.textContent.includes(${JSON.stringify(title)})`, '图形交叉引用');

    const rendered = await page.json(`JSON.stringify((() => ({
      figure: document.querySelector('#fig-traffic')?.classList.contains('viz-figure'),
      title: document.querySelector('#fig-traffic .fig-title')?.textContent,
      svg: Boolean(document.querySelector('#fig-traffic svg')),
      xref: document.querySelector('a.xref')?.textContent,
      toc: [...document.querySelectorAll('#toc .toc-num')].map((item) => item.textContent),
    }))())`);
    assert.equal(rendered.figure, true);
    assert.equal(rendered.svg, true);
    assert.match(rendered.title, /图 1/);
    assert.match(rendered.xref, /图 1 .*虚构服务访问量比较/);
    assert.deepEqual(rendered.toc, ['1'], JSON.stringify(rendered));

    await page.evaluate(`(() => {
      const text = document.querySelector('#review-quote').firstChild;
      const start = text.data.indexOf(${JSON.stringify(selected)});
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + ${selected.length});
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    })()`);
    await waitFor(page, `!document.querySelector('.cm-action').hidden`, '划词评论入口');
    await page.evaluate("document.querySelector('.cm-action').click()");
    await page.evaluate(`(() => {
      const input = document.querySelector('.cm-input');
      input.value = '核对这段虚构说明';
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    })()`);
    await waitFor(page, 'document.querySelectorAll(".cm-item").length === 1', '保存后的评论面板');

    await waitFor(page, `document.querySelector('.viz-body svg').width.baseVal.value === document.querySelector('.main').clientWidth - 40`, '批注占列后重排');
    assert.ok(await page.evaluate(`document.querySelector('.cm-panel').getBoundingClientRect().left > document.querySelector('.main').getBoundingClientRect().right`));
    const comment = await page.json(`JSON.stringify((() => ({
      quote: document.querySelector('.cm-item .cm-quote')?.textContent,
      body: document.querySelector('.cm-item .cm-text')?.textContent,
      label: document.querySelector('.cm-item .cm-jump')?.textContent,
      storage: localStorage.getItem('htmlview-comments:browser-fixture'),
    }))())`);
    assert.equal(comment.quote, selected);
    assert.equal(comment.body, '核对这段虚构说明');
    assert.match(comment.label, /^§\d+ /);
    assert.match(comment.storage, /核对这段虚构说明/);

    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text) => { window.__reviewExport = text; return Promise.resolve(); } } })`);
    await page.evaluate("document.querySelector('.cm-copy').click()");
    await waitFor(page, 'typeof window.__reviewExport === "string"', '评论导出文本');
    const exported = await page.evaluate('window.__reviewExport');
    assert.equal(exported, `Review comments on ${file}\n\n> ${selected}\n核对这段虚构说明\n`);

    // Escape 关闭未保存编辑框，保留已保存评论。
    await page.evaluate(`(() => {
      const text = document.querySelector('#review-quote').firstChild;
      const range = document.createRange();
      range.selectNodeContents(text);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    await waitFor(page, `!document.querySelector('.cm-action').hidden`, '第二次划词评论入口');
    await page.evaluate("document.querySelector('.cm-action').click()");
    await page.evaluate("document.querySelector('.cm-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    assert.equal(await page.evaluate('document.querySelectorAll(".cm-item").length'), 1);
    assert.equal(await page.evaluate('document.querySelector(".cm-editor").hidden'), true);
  } finally {
    await page?.close();
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('document figures reflow at container width and expand without losing anchors or source', { skip: !chrome && '未找到 Chrome' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-layout-'));
  const source = join(dir, 'charts.md');
  const file = join(dir, 'charts.html');
  const spec = JSON.stringify({ chart: 'bar', title: '订单量', data: [{ q: '甲', v: 3 }, { q: '乙', v: 4 }], encode: { category: 'q', value: 'v' } });
  const chart = '```kchart\n' + spec + '\n```';
  const diagram = '```mermaid\n---\ntitle: 履约\n---\nflowchart LR\nA[支付] --> B{命中?} -->|是| C[发货]\nB -->|否| D[查询仓库] --> C\n```';
  writeFileSync(source, ['# 订单', '## 变化', '正文。', ':::grid 3', chart, chart, chart, ':::', chart, chart,
    ':::grid 2', diagram, diagram, ':::', ':::grid 1:2', '左栏', chart, ':::', ':::grid 2:1', '左侧宽文字', chart, ':::',
    '| 名称 | 状态 |\n|---|---|\n| 甲 | 正常 |'].join('\n\n'));
  let browser;
  try {
    await buildDoc([source, '--out', file, '--width', '100%']);
    browser = await launchBrowser({ chromePath: chrome });
    const page = await browser.newPage();
    const viewport = width => page.setViewport({ width, height: 900 });
    await viewport(1920);
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(`window.q = s => document.querySelector(s); window.all = s => [...document.querySelectorAll(s)];`);
    await waitFor(page, `all('.viz-expand').length === 9 && all('.viz-body svg').length === 9`, '九张图挂载');
    assert.deepEqual(await page.evaluate(`all('.grid').map(g => g.dataset.cols)`), ['3', '2', '1:2', '2:1']);
    assert.deepEqual(await page.evaluate(`all('.fig-num').map(n => n.textContent)`), Array.from({ length: 9 }, (_, i) => `图 ${i + 1}`));
    assert.ok(await page.evaluate(`q('.main').clientWidth === 1584 && q('.doc-body p').clientWidth === 900 && q('.table-wrap').offsetWidth === q('.main').clientWidth`));
    const fit = `all('.viz-body').filter(b => b.parentNode.querySelector('pre[data-viz="kchart"]')).every(b => b.querySelector('svg')?.width.baseVal.value === b.clientWidth - 40)`;
    for (const [width, columns] of [[1920, 3], [1280, 3], [390, 1], [1100, 1], [1440, 3], [2560, 3], [3840, 3]]) {
      await viewport(width);
      await waitFor(page, fit, '容器变化后按真实宽度重排');
      const sizes = await page.evaluate(`(() => {
        const cards = all('.viz-figure'), top = cards[0].offsetTop;
        return { count: cards.filter(c => c.offsetTop === top).length, solo: cards.slice(3, 5).map(c => c.clientWidth),
          main: q('.main').clientWidth, page: document.documentElement.scrollWidth,
          aligned: all('.doc-head, h2, section > p, .grid, .table-wrap').every(e => e.offsetLeft === q('.doc-head').offsetLeft),
          ratios: all('.grid').slice(2).map(g => [...g.children].map(el => el.clientWidth)),
          overflow: q('#fig-viz-6 .viz-body').scrollWidth - q('#fig-viz-6 .viz-body').clientWidth };
      })()`);
      assert.equal(sizes.page, width);
      assert.equal(sizes.count, columns, `视口 ${width}`);
      assert.deepEqual(sizes.solo, [sizes.main, sizes.main], '未分组的相邻数据图也不并排');
      assert.equal(sizes.main, width - (width === 390 ? 24 : 336));
      assert.ok(sizes.aligned, JSON.stringify(sizes));
      const [[a, b], [c, d]] = sizes.ratios;
      if (columns === 1) assert.deepEqual([a, b, c, d], Array(4).fill(sizes.main));
      else assert.ok(Math.abs(a * 2 - b) <= 1 && Math.abs(d * 2 - c) <= 1, JSON.stringify(sizes));
      if (width === 390) assert.ok(sizes.overflow > 0, '手机局部滚动');
      else await waitFor(page, `all('.viz-body').every(b => b.scrollWidth <= b.clientWidth + 1)`, '宽图可换行时不截断');
    }
    await page.evaluate(`window.original = q('#fig-viz-1 .viz-body svg'); q('.viz-expand').focus(); q('.viz-expand').click()`);
    await waitFor(page, `q('dialog[open] .viz-body svg')`, '放大重绘');
    assert.ok(await page.evaluate(`q('dialog .viz-body svg').clientWidth > original.clientWidth && q('dialog').contains(document.activeElement)`));
    assert.ok(await page.evaluate(`new Set(all('[id]').map(n => n.id)).size === all('[id]').length`));
    assert.equal(await page.evaluate(`q('dialog pre').textContent`), spec);
    assert.ok(await page.evaluate(`q('.viewer-tools [title="放大"]').click(); q('dialog .viz-body').scrollWidth > q('dialog .viz-body').clientWidth`));
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(page, `!q('dialog') && document.activeElement === q('.viz-expand')`, '退出后焦点还原');
    assert.ok(await page.evaluate(`original === q('#fig-viz-1 .viz-body svg') && all('.fig-num').length === 9`));
    await page.evaluate(`document.documentElement.dataset.mode = 'export'`);
    assert.equal(await page.evaluate(`q('.viz-expand').offsetWidth`), 0);
    await page.setMedia('print');
    await viewport(688);
    await waitFor(page, `all('.viz-figure').every(f => f.clientWidth === 688 && !f.querySelector('button').offsetWidth)`, '打印单列');
    await page.setMedia('');
    await viewport(1920);
    writeFileSync(source, ['# 普通文档', '## 内容', '正文。', chart, chart].join('\n\n'));
    await buildDoc([source, '--out', file, '--width', '800px']);
    await page.goto(pathToFileURL(file).href);
    assert.equal(await page.evaluate(`document.querySelector('.main').clientWidth`), 800);
    assert.equal(await page.evaluate(`document.querySelectorAll('.grid').length`), 0);
    await buildDoc([source, '--out', file, '--width', '90%']);
    await page.goto(pathToFileURL(file).href);
    assert.equal(await page.evaluate(`document.querySelector('.main').clientWidth`), 1456);
    await buildDoc([source, '--out', file, '--type', 'explainer', '--width', '1440px']);
    await page.goto(pathToFileURL(file).href);
    assert.ok(await page.evaluate(`!document.querySelector('.side') && document.querySelector('.main').clientWidth === 1440`));
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 意图：标题、导语和摘要排在 .doc-body 之前，也要能评论；刷新后仍定位到原文，不落到目录里的同名文字。
test('doc comments cover the title, lead and summary before the first chapter', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-lead-'));
  let browser;
  try {
    const source = join(dir, 'lead.md');
    const file = join(dir, 'lead.html');
    writeFileSync(source, '# 虚构系统\n\n服务概览\n\n第二段虚构导语。\n\n## 服务概览\n\n章节正文。\n');
    await buildDoc([source, '--out', file, '--theme', 'claude', '--lang', 'zh-CN']);
    browser = await launchBrowser({ chromePath: chrome });
    const page = await browser.newPage();
    // 窄屏时移动端目录可见，且排在导语之前。
    await page.setViewport({ width: 600, height: 900 });
    await page.goto(pathToFileURL(file).href);
    // 选中后等过防抖时间，返回是否出现评论入口。
    const select = (start, end = start) => page.evaluate(`(async () => {
      const range = document.createRange();
      range.setStart(${start}, 0);
      range.setEnd(${end}, ${end}.childNodes.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return !document.querySelector('.cm-action').hidden;
    })()`);
    const lead = `document.querySelector('.main > section p')`;
    const chapter = `document.querySelector('.doc-body p')`;
    assert.equal(await page.evaluate(`${lead}.closest('.doc-body') === null`), true, '导语在 .doc-body 之外');
    assert.equal(await select(`document.querySelector('h1')`), true, '标题');
    assert.equal(await select(lead, chapter), true, '从导语选到章节');
    assert.equal(await select(chapter), true, '章节正文');
    await page.evaluate(`document.querySelector('.toc-mobile').open = true`);
    assert.equal(await select(`document.querySelector('.toc-mobile a')`), false, '目录');
    assert.equal(await select(lead), true, '导语');
    await page.evaluate(`document.querySelector('.cm-action').click()`);
    await page.evaluate(`document.querySelector('.cm-input').value = '核对导语'; document.querySelector('.cm-save').click();`);
    await page.goto(pathToFileURL(file).href);
    await waitFor(page, 'document.querySelectorAll(".cm-item").length === 1', '刷新后保留评论');
    assert.deepEqual(await page.json(`JSON.stringify((() => {
      const [range] = CSS.highlights.get('doc-comment');
      return { where: document.querySelector('.cm-jump').textContent, text: range.toString(), lead: ${lead}.contains(range.startContainer) };
    })())`), { where: '正文开头', text: '服务概览', lead: true });
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 意图：评论必须落在读者选的那一处，不是同名文字的第一处；刷新、图形重画后不变。导出用最少的字让每条引用只对应一处。
test('doc comments anchor to the selected occurrence and export minimal unambiguous quotes', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-anchor-'));
  let browser;
  try {
    const source = join(dir, 'anchor.md');
    const file = join(dir, 'anchor.html');
    const long = '这一段从独特的开头讲起，中间依次说明虚构服务的部署、监控、扩容和回滚步骤，再补充几条虚构的注意事项，最后落到独特的结尾。';
    writeFileSync(source, `# 虚构系统

## 第一章

前面提到重复词。

后面又见重复词。

查看[参考链接文字](https://example.com)即可。

${long}

| 名称 | 状态 |
| --- | --- |
| 甲服务 | 正常 |
| 乙服务 | 正常 |

\`\`\`mermaid
---
title: 虚构流程
---
flowchart TD
  A[接收请求] --> B[返回结果]
\`\`\`
`);
    await buildDoc([source, '--out', file, '--theme', 'claude', '--lang', 'zh-CN']);
    browser = await launchBrowser({ chromePath: chrome });
    const page = await browser.newPage();
    await page.setViewport({ width: 1500, height: 1000 });
    const open = async () => {
      await page.goto(pathToFileURL(file).href);
      await page.evaluate('HtmlViewViz.ready()');
      await page.evaluate(`window.textNode = (selector, text) => {
        for (const host of document.querySelectorAll(selector)) {
          const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(text)) return node;
        }
        throw new Error('找不到：' + text);
      }; true`);
    };
    const add = async (selector, text, comment) => {
      await page.evaluate(`(() => {
        const node = textNode(${JSON.stringify(selector)}, ${JSON.stringify(text)});
        const start = node.data.indexOf(${JSON.stringify(text)});
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + ${text.length});
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      })()`);
      await waitFor(page, `!document.querySelector('.cm-action').hidden`, `评论入口：${text}`);
      await page.evaluate(`document.querySelector('.cm-action').click();
        document.querySelector('.cm-input').value = ${JSON.stringify(comment)};
        document.querySelector('.cm-save').click();`);
    };
    // 每条高亮所在的可见段落或图形文字。
    const marks = () => page.json(`JSON.stringify([...CSS.highlights.get('doc-comment')].map((range) => {
      const host = range.startContainer.parentElement;
      return { text: range.toString(), host: (host.closest('p, tr') || host).textContent.trim().replace(/\\s+/g, ' '), visible: range.getClientRects().length > 0 };
    }))`);

    await open();
    await add('.doc-body p:nth-of-type(2)', '重复词', '换个说法\n> 看第二处');
    await add('.doc-body tr:nth-child(2) td:nth-child(2)', '正常', '改为告警');
    await add('.viz-figure svg text', '返回结果', '补上错误分支');
    await add('.doc-body p', long, '太长');
    const expected = [
      { text: '重复词', host: '后面又见重复词。', visible: true },
      { text: '正常', host: '乙服务正常', visible: true },
      { text: '返回结果', host: '返回结果', visible: true },
      { text: long, host: long, visible: true },
    ];
    const byHost = (list) => list.sort((a, b) => (a.host < b.host ? -1 : 1));
    assert.deepEqual(byHost(await marks()), byHost(expected), '保存后');
    await open();
    await waitFor(page, `CSS.highlights.get('doc-comment')?.size === 4`, '图形画出后重新定位');
    assert.deepEqual(byHost(await marks()), byHost(expected), '刷新后');
    assert.equal(await page.evaluate(`document.querySelectorAll('.cm-missing').length`), 0);

    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text) => { window.__reviewExport = text; return Promise.resolve(); } } })`);
    await page.evaluate("document.querySelector('.cm-copy').click()");
    await waitFor(page, 'typeof window.__reviewExport === "string"', '评论导出文本');
    const exported = await page.evaluate('window.__reviewExport');
    assert.equal(exported, [
      `Review comments on ${file}`,
      '(⟦⟧ = selected text, rest is context; […] = omitted)',
      '',
      '> 又见⟦重复词⟧。',
      '换个说法',
      '\\> 看第二处',
      '',
      '> 这一段从独特的开头讲起，中间依次 […] 的注意事项，最后落到独特的结尾。',
      '太长',
      '',
      '> 乙服务\t⟦正常⟧',
      '改为告警',
      '',
      '> 返回结果',
      '补上错误分支',
      '',
    ].join('\n'));

    // 源码软换行不拆引用；省略长引用时不切坏 emoji；极常见的字也要很快定位。
    const soft = '软换行的开头文字虚构甲乙丙丁🚀';
    const many = '的'.repeat(20000);
    await page.evaluate(`localStorage.clear()`);
    await open();
    const quotes = await page.json(`(async () => {
      const p = document.querySelector('.doc-body p');
      p.textContent = ${JSON.stringify(soft)} + '\\n' + '中间一段虚构说明文字用来撑长这条引用的内容'.repeat(2) + '🚀结尾虚构文字甲乙丙丁戊己庚辛';
      const extra = document.querySelector('.doc-body p:nth-of-type(2)');
      extra.textContent = ${JSON.stringify(many)};
      await new Promise((resolve) => setTimeout(resolve, 100));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text) => { window.__reviewExport = text; return Promise.resolve(); } } });
      const add = async (node, from, to) => {
        const range = document.createRange();
        range.setStart(node, from); range.setEnd(node, to);
        getSelection().removeAllRanges(); getSelection().addRange(range);
        await new Promise((resolve) => setTimeout(resolve, 400));
        document.querySelector('.cm-action').click();
        document.querySelector('.cm-input').value = 'x';
        const start = performance.now();
        document.querySelector('.cm-save').click();
        return performance.now() - start;
      };
      await add(p.firstChild, 0, p.firstChild.length);
      await add(p.firstChild, 9, 20);
      const ms = await add(extra.firstChild, 10000, 10001);
      const at = [...CSS.highlights.get('doc-comment')].find((r) => r.toString() === '的').startOffset;
      document.querySelector('.cm-copy').click();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return JSON.stringify({ ms, at, text: window.__reviewExport });
    })()`);
    assert.equal(quotes.at, 10000);
    assert.ok(quotes.ms < 1000, `定位耗时 ${quotes.ms} ms`);
    assert.ok(quotes.text.isWellFormed(), 'emoji 完整');
    assert.match(quotes.text, /> 软换行的开头文字虚构甲乙丙丁🚀 \[…\] 🚀?结尾虚构文字甲乙丙丁戊己庚辛\n/);
    assert.match(quotes.text, /> 构甲乙丙丁🚀 中间一\nx/, '软换行是空格');
    assert.match(quotes.text, /> 的\n\(match 10004 of 20007 in rendered text\)\nx/);
    await page.evaluate('localStorage.clear()');
    await open();

    // 拖动链接由浏览器接管，只有 pointercancel；之后用键盘选字仍要出现评论入口。
    const link = await page.json(`JSON.stringify((() => {
      window.__cancelled = false;
      document.addEventListener('pointercancel', () => { window.__cancelled = true; });
      const a = textNode('.doc-body a[href^="https"]', '参考链接文字').parentElement;
      a.scrollIntoView({ block: 'center' });
      const r = a.getBoundingClientRect();
      return { left: r.left, right: r.right, y: r.top + r.height / 2 };
    })())`);
    const mouse = (type, x, buttons) => page.send('Input.dispatchMouseEvent', { type, x, y: link.y, button: 'left', buttons, clickCount: 1 });
    await mouse('mousePressed', link.left + 2, 1);
    for (let i = 1; i <= 5; i += 1) await mouse('mouseMoved', link.left + 2 + (link.right - link.left) * i / 5, 1);
    await mouse('mouseReleased', link.right, 0);
    await waitFor(page, 'window.__cancelled', '链接拖动');
    await add('.doc-body p', '前面提到', '拖动链接后仍可评论');
    assert.equal(await page.evaluate('document.querySelectorAll(".cm-item").length'), 1);
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 原样保留长表名：普通段落和提示条都需在手机内换行，云音的「注意」标签在屏幕和打印上都要读得清。
test('Cloud Music report keeps long identifiers and passes rendered checks', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-wrap-'));
  try {
    const source = join(dir, 'report.md');
    const file = join(dir, 'report.html');
    const tableName = 'example_warehouse_team.dim_itm_example_community_resource_long_tag_daily_archive';
    writeFileSync(source, `# 虚构报告\n\n## 数据口径\n\n来源：${tableName}（示例）。\n\n> [!NOTE]\n> 数据来源：${tableName}（示例）。\n\n> [!WARNING]\n> 首周只含四天。\n`);
    await buildDoc([source, '--out', file, '--type', 'report', '--theme', 'cloudmusic', '--lang', 'zh-CN']);
    assert.equal(readFileSync(file, 'utf8').split(tableName).length - 1, 2);
    const result = await renderCheck(file, { chromePath: chrome });
    assert.deepEqual(result.failures, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 意图：代码块复制与图形一致——只有图标，平时隐藏，悬停或聚焦显示，触屏常显，导出隐藏；点击复制代码原文。
test('doc code blocks copy through a hover-revealed icon', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-code-copy-'));
  const code = 'const a = 1;\nconsole.log(a < 2);';
  let browser;
  try {
    const source = join(dir, 'code.md');
    const file = join(dir, 'code.html');
    writeFileSync(source, `# 代码复制\n\n段落。\n\n\`\`\`js\n${code}\n\`\`\`\n`);
    await buildDoc([source, '--out', file, '--theme', 'paper', '--lang', 'zh-CN']);
    browser = await launchBrowser({ chromePath: chrome });
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 800 });
    await page.goto(pathToFileURL(file).href);
    const button = `document.querySelector('.code .code-head > .code-copy')`;
    const opacity = `getComputedStyle(${button}).opacity`;
    assert.deepEqual(await page.json(`JSON.stringify({count:document.querySelectorAll('.code-copy').length,text:${button}.textContent,label:${button}.getAttribute('aria-label'),icon:!!${button}.querySelector(':scope > svg[aria-hidden="true"]'),old:document.querySelectorAll('.code .btn').length})`),
      { count: 1, text: '', label: '复制代码', icon: true, old: 0 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    assert.equal(await page.evaluate(opacity), '0', '未悬停时隐藏');
    const center = await page.json(`JSON.stringify((()=>{const r=document.querySelector('.code pre').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})())`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x, y: center.y });
    await waitFor(page, `${opacity} === '1'`, '悬停代码块显示图标');
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text) => { window.__copied = text; return Promise.resolve(); } } })`);
    await page.evaluate(`${button}.click()`);
    await waitFor(page, 'typeof window.__copied === "string"', '复制代码');
    assert.equal(await page.evaluate('window.__copied'), code);
    await waitFor(page, `${button}.getAttribute('aria-label') === '已复制'`, '复制成功提示');
    await waitFor(page, `${button}.getAttribute('aria-label') === '复制代码'`, '按钮状态恢复');
    await page.evaluate('document.activeElement?.blur()');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await waitFor(page, `${opacity} === '0'`, '移开后隐藏');
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await waitFor(page, `${opacity} === '1'`, '触屏常显');
    await page.evaluate(`document.documentElement.dataset.mode = 'export'`);
    assert.equal(await page.evaluate(`getComputedStyle(${button}).display`), 'none', '导出隐藏');
    await page.evaluate(`delete document.documentElement.dataset.mode`);
    await page.setMedia('print');
    assert.equal(await page.evaluate(`getComputedStyle(${button}).display`), 'none', '打印隐藏');
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 意图：文档样式排在主题之后，不能把主题专属的编号色、编号样式与圆角重设回默认值。
test('doc pages keep each theme file\'s numbering and radius', { skip: !chrome && '未找到可执行 Chrome；设置 CHROME_PATH 后自动启用此浏览器回归' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'htmlview-doc-theme-'));
  const expected = {
    claude: { color: getTheme('claude').accent, style: 'decimal', radius: '10px' },
    terminal: { color: getTheme('terminal').accent, style: 'decimal-leading-zero', radius: '0px' },
    cloudmusic: { color: getTheme('cloudmusic').accent, style: 'decimal', radius: '12px' },
  };
  let browser;
  try {
    browser = await launchBrowser({ chromePath: chrome });
    const page = await browser.newPage();
    for (const [theme, want] of Object.entries(expected)) {
      const file = join(dir, `${theme}.html`);
      writeFileSync(file, renderShell({
        kind: 'doc', lang: 'zh-CN', title: '虚构主题样式', theme, attrs: { 'data-layout': 'single' }, meta: { 'doc:type': 'doc', 'doc:id': `theme-${theme}` },
        content: '\n<div class="doc-body"><section><h2 id="sec-a">章节</h2><p>正文</p></section></div>\n', styles: [readAsset('page/doc.css')],
      }), 'utf8');
      await page.goto(pathToFileURL(file).href);
      const got = await page.json(`JSON.stringify((() => {
        const root = getComputedStyle(document.documentElement), number = getComputedStyle(document.querySelector('.doc-body h2'), '::before');
        const swatch = document.body.appendChild(document.createElement('i'));
        swatch.style.color = ${JSON.stringify(want.color)};
        return { color: number.color, accent: getComputedStyle(swatch).color, style: root.getPropertyValue('--num-style').trim(), radius: root.getPropertyValue('--radius').trim() };
      })())`);
      assert.equal(got.color, got.accent, `${theme} heading numbers use the theme accent`);
      assert.equal(got.style, want.style, `${theme} numbering style`);
      assert.equal(got.radius, want.radius, `${theme} radius`);
    }
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
