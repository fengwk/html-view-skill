import { test } from 'vitest';
import assert from 'node:assert/strict';
import { diagram } from '../dist/esm/node.js';
import { parseGraph } from '../src/diagram/graph-parse.js';
import { layoutGraph } from '../src/diagram/graph-layout.js';
import { repairRoutes, placeGraphLabels, indexSegs, segShares, segCrossesCount } from '../src/diagram/graph-route.js';
import { inspectDiagram } from './helpers/conformance.mjs';
import { checkScene } from './helpers/geometry.mjs';

// Count changes of axis, not cubic segments: each rounded elbow has its own cubic.
function axes(edge) {
  const runs = [];
  for (const { p0, p1 } of edge.segments) {
    const axis = Math.abs(p0.x - p1.x) < .01 ? 'y' : Math.abs(p0.y - p1.y) < .01 ? 'x' : null;
    if (axis && axis !== runs.at(-1)) runs.push(axis);
  }
  return runs.join('');
}

// Keep the surrounding branches: they put the next tip only 10.92px beyond the side vertex.
function decisions(size, direction) {
  const body = `A["离线任务<br/>按昨日 0 点关系还原收藏数"] --> B["Nydus 消息与新主题<br/>新增：主题与消费组"]
B --> C["新增消费者<br/>收藏数重算消息监听<br/>备注：本次新增触发点"]
C --> D{"消息格式合法"}
D -- 否 --> E["记录错误日志并丢弃"]
D -- 是 --> F{"${'判'.repeat(size)}"}
F -- 否 --> G["跳过，由当天任务重新比对"]
F -- 是 --> H["新增事务"]
H --> I["先锁总数行<br/>并推进校准日期"]
H --> J["读每日表中<br/>基准日之后的增量"]
J --> K["总数 = 基准数 + 增量"]`;
  const { model, errors } = parseGraph(body, { kind: 'flowchart', header: `flowchart ${direction}`, lang: 'zh' });
  assert.deepEqual(errors, []);
  const measure = (text, { size, weight }) => [...text].length * size * (weight >= 600 ? 1.04 : 1);
  return layoutGraph(model, { measure });
}

for (const direction of ['TB', 'BT']) test(`${direction}: adjacent decisions avoid the width-dependent four-turn hook`, () => {
  for (let size = 4; size <= 10; size++) {
    const g = decisions(size, direction);
    const edge = g.edges.find(e => e.from === 'D' && e.to === 'F');
    assert.match(axes(edge), /^(x?y|yx)$/, `size ${size}: ${axes(edge)}`);
    assert.ok(edge.labelRect);
    if (size === 7) {
      const target = g.nodes.find(n => n.id === 'F');
      assert.equal(axes(edge), 'xy');
      assert.ok(Math.abs(edge.end.x - target.x - target.w / 2) < .01);
      assert.equal(edge.end.y, direction === 'TB' ? target.y : target.y + target.h);
    }
  }
});

// The short jog on the wide decision can still be straightened in repair.
// With a narrower decision it must turn, but has room for a centred arrow.
for (const dir of ['TB', 'BT']) test(`${dir}: prefer straight arrivals over centring a bent branch`, () => {
  for (const size of [7, 13]) {
    const g = decisions(size, dir);
    const edge = g.edges.find(e => e.to === 'H');
    const node = g.nodes.find(n => n.id === 'H');
    if (size === 13) assert.equal(axes(edge), 'y');
    else {
      const fork = g.nodes.find(n => n.id === 'F');
      assert.equal(axes(edge), 'xy');
      assert.equal(edge.start.x, fork.x + fork.w);
      assert.equal(axes(g.edges.find(e => e.from === 'H' && e.to === 'J')), 'y');
      assert.ok(Math.abs(edge.end.x - node.x - node.w / 2) < .01);
    }
  }
});

function flow(body, dir, opts = {}) {
  const { model, errors } = parseGraph(body, { kind: 'flowchart', header: `flowchart ${dir}`, lang: 'zh', ...opts });
  assert.deepEqual(errors, []);
  return layoutGraph(model);
}

for (const dir of ['TB', 'BT', 'LR', 'RL']) {
  const horizontal = ['LR', 'RL'].includes(dir);
  const side = horizontal ? 'y' : 'x';
  const along = horizontal ? 'x' : 'y';
  test(`${dir}: an unobstructed lateral destination takes one native rounded elbow`, () => {
    const span = horizontal ? 'h' : 'w';
    const labels = horizontal ? ['网关', 'API', '入口', 'API 网关', '统一流量接入网关'] : ['网关', 'API', '入口', 'API 网关'];
    for (const label of labels) for (const order of [['订单', '库存'], ['库存', '订单']]) {
      const g = flow(order.map(id => `A[${label}] --> ${id}`).join('\n'), dir);
      const [main, branch] = g.edges;
      assert.equal(axes(main), along);
      assert.equal(axes(branch), side + along);
      assert.equal(branch.segments.filter(s => s.kind === 'corner').length, 1);
      const source = g.nodes.find(n => n.id === 'A');
      const target = g.nodes.find(n => n.id === branch.to);
      assert.ok(Math.abs(branch.start[side] - (source[side] + source[span])) < .01);
      assert.ok(Math.abs(branch.end[side] - (target[side] + target[span] / 2)) < .01);
    }
  });
  test(`${dir}: no micro-step, phantom gap or crossing between a retry and the labelled branch`, () => {
    const span = horizontal ? 'w' : 'h';
    for (const fix of ['修正', '修正数据']) for (const text of ['否', '重试', 'retry']) {
      const base = flow(`接收 --> A{校验通过}\nA -->|是| 保存\nA -->|${text}| ${fix}`, dir);
      const g = flow(`接收 --> A{校验通过}\nA -->|是| 保存\nA -->|${text}| ${fix}\n${fix} --> A`, dir);
      const [, , branch, retry] = g.edges;
      assert.ok(branch.labelRect);
      assert.equal(axes(branch), side + along);
      assert.equal(branch.segments.filter(s => s.kind === 'corner').length, 1);
      assert.equal(axes(retry), side + along + side);
      const sign = ['BT', 'RL'].includes(dir) ? -1 : 1;
      assert.ok(sign * (branch.start[along] - retry.end[along]) > 0);
      assert.ok(retry.segments.every(s => s.kind !== 'jump'));
      // Outer return without gap tracks must not inflate the rank gap.
      assert.equal(g[horizontal ? 'width' : 'height'], base[horizontal ? 'width' : 'height']);
    }
    // Multi-step retry loops also return cleanly via the outer channel.
    const g2 = flow(`接收 --> A{校验通过}\nA -->|是| 保存\nA -->|否| 修正\n修正 --> 复核\n复核 --> A`, dir);
    const retry2 = g2.edges.find(e => e.from === '复核' && e.to === 'A');
    assert.equal(axes(retry2), side + along + side);
    assert.ok(retry2.segments.every(s => s.kind !== 'jump'));
  });
}

// Inspect the rendered scene as well as the route data: labels and rounded
// corners are painted after placement. No coordinates or fixture IDs in the rules.
test('dense skips, nested decisions and retry loops keep their clearance across widths', () => {
  const dense = `A[节点B] --> C[End]\nB[开始] --> D[入口]\nC --> E[Load]\nD --> F[校验]\nA --> D\nB --> E\nA --> F\nB --> F\nC --> F`;
  for (const dir of ['TB', 'BT', 'LR', 'RL']) for (const width of [360, 480, 800]) {
    const sources = [dense];
    for (const text of ['校验', '检查输入内容', 'Check permissions']) for (const flip of [false, true]) {
      const pair = [`Q -->|是| B[保存]`, `Q -->|否| C[修正]`];
      const fork = `A[接收] --> Q{${text}}\n${(flip ? pair.reverse() : pair).join('\n')}`;
      sources.push(`${fork}\nC --> Q`, `${fork}\nC --> X{${text}}\nX --> Y\nX --> Z`);
    }
    for (const body of sources) {
      const source = `flowchart ${dir}\n${body}`;
      const result = inspectDiagram(source, { width, lang: 'en' });
      assert.deepEqual(result, { diagnostics: [], geometry: [] }, `${width}: ${source}`);
    }
  }
});

function minArrivalGap(geometry) {
  let min = Infinity;
  const byTo = new Map();
  for (const e of geometry.edges) {
    if (e.self || e.style === 'invisible' || !e.end) continue;
    const list = byTo.get(e.to) ?? [];
    for (const prev of list) min = Math.min(min, Math.hypot(prev.x - e.end.x, prev.y - e.end.y));
    list.push(e.end);
    byTo.set(e.to, list);
  }
  return min;
}

function edgeCrossings(geometry) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < 1;
  const cross = (a, b) => !near(a.p0, b.p0) && !near(a.p0, b.p1) && !near(a.p1, b.p0) && !near(a.p1, b.p1)
    && side(a.p0, a.p1, b.p0) * side(a.p0, a.p1, b.p1) < -1e-6
    && side(b.p0, b.p1, a.p0) * side(b.p0, b.p1, a.p1) < -1e-6;
  let count = 0;
  for (let i = 0; i < geometry.edges.length; i++) {
    for (let j = i + 1; j < geometry.edges.length; j++) {
      for (const a of geometry.edges[i].segments) {
        if (a.kind === 'corner' || a.kind === 'jump') continue;
        for (const b of geometry.edges[j].segments) {
          if (b.kind === 'corner' || b.kind === 'jump') continue;
          if (cross(a, b)) count++;
        }
      }
    }
  }
  return count + geometry.edges.reduce((n, e) => n + e.segments.filter(s => s.kind === 'jump').length / 2, 0);
}

test('multi-in diamond retries keep arrowheads separated without crossing explosion', () => {
  const body = `R1[来源1] --> A{校验通过}\nR2[来源2] --> A\nA -->|是| 保存\nA -->|否| 修正\n修正 --> A`;
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const g = flow(body, dir);
    assert.ok(minArrivalGap(g) >= 8, `${dir}: arrival gap ${minArrivalGap(g)}`);
    assert.ok(edgeCrossings(g) <= 1, `${dir}: crossings ${edgeCrossings(g)}`);
    assert.deepEqual(inspectDiagram(`flowchart ${dir}\n${body}`, { width: 800, lang: 'zh' }), { diagnostics: [], geometry: [] });
  }
});

test('non-box shapes and self-loops never trigger lateral flank elbows', () => {
  const cases = [
    `A@{ shape: sm-circ, label: "起点标签" } --> B[步骤一]\nA --> C[步骤二]`,
    `A@{ shape: f-circ, label: "汇聚标签" } --> B[步骤一]\nA --> C[步骤二]`,
    `A@{ shape: hourglass, label: "合并" } --> B[步骤一]\nA --> C[步骤二]`,
    `A@{ shape: fork }\nA --> B[步骤一]\nA --> C[步骤二]\nA --> A`,
    `A@{ shape: sm-circ }\nA --> B[步骤一]\nA --> C[步骤二]\nA --> A`,
  ];
  for (const dir of ['TB', 'LR']) for (const body of cases) {
    const g = flow(body, dir);
    assert.equal(edgeCrossings(g), 0, `${dir}: ${body}`);
    assert.equal(axes(g.edges.find(e => e.to === 'C')), dir === 'TB' ? 'yxy' : 'xyx', `${dir}: ${body}`);
    assert.deepEqual(inspectDiagram(`flowchart ${dir}\n${body}`, { width: 800, lang: 'zh' }), { diagnostics: [], geometry: [] });
  }
});

test('unlabelled and choice-shaped decisions balance identically and do not mutate input models', () => {
  const variants = [
    `A["离线任务<br/>按昨日 0 点关系还原收藏数"] --> B["Nydus 消息与新主题<br/>新增：主题与消费组"]\nB --> C["新增消费者<br/>收藏数重算消息监听<br/>备注：本次新增触发点"]\nC --> D{"消息格式合法"}\nD --> E["记录错误日志并丢弃"]\nD --> F{"判判判判判判判"}\nF --> G["跳过，由当天任务重新比对"]\nF --> H["新增事务"]\nH --> I["先锁总数行<br/>并推进校准日期"]\nH --> J["读每日表中<br/>基准日之后的增量"]\nJ --> K["总数 = 基准数 + 增量"]`,
    `A["离线任务<br/>按昨日 0 点关系还原收藏数"] --> B["Nydus 消息与新主题<br/>新增：主题与消费组"]\nB --> C["新增消费者<br/>收藏数重算消息监听<br/>备注：本次新增触发点"]\nC --> D@{ shape: choice, label: "消息格式合法" }\nD -- 否 --> E["记录错误日志并丢弃"]\nD -- 是 --> F@{ shape: choice, label: "判判判判判判判" }\nF -- 否 --> G["跳过，由当天任务重新比对"]\nF -- 是 --> H["新增事务"]\nH --> I["先锁总数行<br/>并推进校准日期"]\nH --> J["读每日表中<br/>基准日之后的增量"]\nJ --> K["总数 = 基准数 + 增量"]`,
  ];
  const measure = (text, { size, weight }) => [...text].length * size * (weight >= 600 ? 1.04 : 1);
  for (const body of variants) {
    const { model, errors } = parseGraph(body, { kind: 'flowchart', header: 'flowchart TB', lang: 'zh' });
    assert.deepEqual(errors, []);
    const before = structuredClone(model);
    const g1 = layoutGraph(model, { measure });
    assert.deepEqual(model, before, 'layoutGraph must not mutate parsed model');
    const g2 = layoutGraph(model, { measure });
    assert.equal(g1.width, g2.width);
    assert.equal(g1.height, g2.height);
    for (const [from, to, want] of [['D', 'F', 'xy'], ['F', 'G', 'xy'], ['F', 'H', 'xy'], ['H', 'J', 'y'], ['J', 'K', 'y']]) {
      assert.equal(axes(g1.edges.find(e => e.from === from && e.to === to)), want, `${from}->${to}`);
    }
  }
});

test('dense cross-layer routing stays retreat-free and consistent across the 30-node boundary', () => {
  const core = `A[节点B] --> C[End]\nB[开始] --> D[入口]\nC --> E[Load]\nD --> F[校验]\nA --> D\nB --> E\nA --> F\nB --> F\nC --> F`;
  const g0 = flow(core, 'BT', { syntax: 'mermaid' });
  const bf = g0.edges.find(e => e.from === 'B' && e.to === 'F');
  assert.ok(bf.segments.some(s => s.kind === 'corner'), 'B->F resolved natively via track ordering');
  assert.ok(bf.segments.every(s => s.kind === 'corner' || s.kind === 'jump' || s.p1.y <= s.p0.y + .01), 'no forward retreat in BT');
  const counts = [];
  for (const total of [29, 30, 31, 32]) {
    const tail = Array.from({ length: total - 6 }, (_, i) => i === 0 ? `F --> T0` : `T${i - 1} --> T${i}`).join('\n');
    const g = flow(`${core}\n${tail}`, 'BT', { syntax: 'mermaid' });
    counts.push([edgeCrossings(g), g.edges.reduce((n, e) => n + Math.max(0, axes(e).length - 1), 0)]);
    assert.deepEqual(inspectDiagram(`flowchart BT\n${core}\n${tail}`, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] });
  }
  assert.ok(counts.every(pair => pair[0] === counts[0][0] && pair[1] === counts[0][1]), `30/31 cliff: ${JSON.stringify(counts)}`);
});

test('mixed labelled/unlabelled fan-in and crowded targets stay crossing-free with separated arrowheads', () => {
  const cases = [
    `N2 --> N4\nN4 -->|是| N5\nN6 --> N7\nN5 -->|否| N8\nN1 -->|重试| N7\nN2 --> N7\nN8 --> N7`,
    `A[网关] --> B[订单]\nA --> C[库存中心服务]\nX[外部服务] --> C\nY[对账] --> C\nZ[风控] --> C`,
  ];
  for (const body of cases) {
    const g = flow(body, 'TB');
    assert.equal(edgeCrossings(g), 0, body);
    assert.ok(minArrivalGap(g) >= 8, `arrival gap ${minArrivalGap(g)}`);
    assert.deepEqual(inspectDiagram(`flowchart TB\n${body}`, { width: 480, lang: 'zh' }), { diagnostics: [], geometry: [] });
  }
});

test('wide single-port bent branches stay centred without a width cliff', () => {
  for (const len of [5, 6, 9, 12]) {
    const g = flow(`A[Start] --> D{判断条件}\nD -->|是| G[左分支]\nD -->|否| H[${'宽'.repeat(len)}]\nH --> I[步骤一]\nH --> J[步骤二]`, 'TB');
    const edge = g.edges.find(e => e.from === 'D' && e.to === 'H');
    const node = g.nodes.find(n => n.id === 'H');
    assert.ok(Math.abs(edge.end.x - (node.x + node.w / 2)) < .01, `len=${len} offCenter=${edge.end.x - (node.x + node.w / 2)}`);
  }
});

test('collinear repair runs when nodes > 30 even without forward projection', () => {
  const nodes = Array.from({ length: 32 }, (_, i) => ({
    id: `N${i}`, x: (i % 8) * 120 + 20, y: Math.floor(i / 8) * 100 + 20, w: 60, h: 36, lines: [`N${i}`],
  }));
  const seg = (x1, y1, x2, y2) => ({ p0: { x: x1, y: y1 }, c1: { x: x1, y: y1 }, c2: { x: x2, y: y2 }, p1: { x: x2, y: y2 } });
  const geom = {
    type: 'flowchart', direction: 'TB', width: 1000, height: 500,
    model: { variant: 'agentflow', nodes, edges: [] },
    nodes, frames: [], labels: [],
    edges: [
      { id: 'e0', from: 'N0', to: 'N8', start: { x: 50, y: 56 }, end: { x: 50, y: 120 }, segments: [seg(50, 56, 50, 120)] },
      { id: 'e1', from: 'N1', to: 'N9', start: { x: 170, y: 56 }, end: { x: 170, y: 120 }, segments: [seg(170, 56, 50, 56), seg(50, 56, 50, 120), seg(50, 120, 170, 120)] },
    ],
  };
  const before = JSON.stringify(geom.edges[1].segments);
  repairRoutes(geom);
  assert.notEqual(JSON.stringify(geom.edges[1].segments), before);
  // Verify the collinear overlap at x = 50 was actually resolved.
  const stillCollinear = geom.edges[1].segments.some(({ p0, p1 }) =>
    Math.abs(p0.x - 50) <= 1.05 && Math.abs(p1.x - 50) <= 1.05 && Math.min(p0.y, p1.y) < 120 && Math.max(p0.y, p1.y) > 56);
  assert.equal(stillCollinear, false, 'repaired edge must no longer overlap x=50');
});

test('outer return skips fixed-glyph labels and respects sibling subgraph frames', () => {
  for (const shape of ['fork', 'cross-circ']) for (const dir of ['TB', 'BT']) {
    const src = `flowchart ${dir}\nA["起点"] --> F@{ shape: ${shape}, label: "并发分叉控制点" }\nF --> B["任务一"]\nF --> C["任务二"]\nF --> D["任务三"]\nD --> F`;
    assert.deepEqual(inspectDiagram(src, { width: 640, lang: 'zh' }), { diagnostics: [], geometry: [] }, `${shape} ${dir}`);
  }
  const withSub = `flowchart TB\nA["起点"] --> M["中间"] --> B["终点"] --> A\nsubgraph Sub["右侧子图"]\n  S1["一"] --> S2["二"] --> S3["三"]\nend\nA --> S1`;
  assert.deepEqual(inspectDiagram(withSub, { width: 800, lang: 'zh' }), { diagnostics: [], geometry: [] });
});

test('LR/RL right-flank self-loops block side-stub extension across loop labels', () => {
  for (const dir of ['LR', 'RL']) {
    for (const extra of ['', '\nB --> B']) {
      const src = `flowchart ${dir}\nA["入口"] --> B{"判断"}\nB -->|自环1| B${extra}\nB -->|左| C["左分支"]\nB -->|右| E["右分支"]\nE -->|重试| B`;
      assert.deepEqual(inspectDiagram(src, { width: 640, lang: 'zh' }), { diagnostics: [], geometry: [] }, `${dir}${extra ? ' 2-loop' : ''}`);
    }
  }
});

test('placeGraphLabels keeps labels on straight runs instead of snapping onto 90-degree corner chords', () => {
  const s = (x0, y0, x1, y1) => ({ p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 } });
  const corner = { p0: { x: 124, y: 100 }, c1: { x: 127.3, y: 100 }, c2: { x: 130, y: 102.7 }, p1: { x: 130, y: 106 } };
  const labelRect = { x: 98, y: 89, w: 40, h: 22 };
  const geom = {
    type: 'flowchart', width: 300, height: 300, nodes: [], frames: [],
    labels: [{ edge: 'e0', ...labelRect }],
    edges: [{ id: 'e0', arrow: true, labelRect: { ...labelRect }, segments: [s(100, 100, 124, 100), corner, s(130, 106, 130, 150)] }],
  };
  placeGraphLabels(geom, () => 40);
  const r = geom.edges[0].labelRect;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  assert.ok(Math.abs(cx - 130) < .1 && cy >= 117 && cy <= 131, `snapped off straight run or covered end arrow: (${cx}, ${cy}) [${r.y}..${r.y + r.h}]`);
});

test('fan-in lower-gap grouping never splits same-source siblings into self-crossings', () => {
  const body = `S["Source"] --> L["Left"]\nS --> M1["Mid1"]\nS --> R["Right"]\nS --> T["Target"]\nX1 --> T\nX2 --> T\nX3 --> T\nX4 --> T\nX5 --> T`;
  const g = flow(body, 'TB');
  const fromS = g.edges.filter(e => e.from === 'S');
  const segs = fromS.flatMap(e => e.segments
    .filter(s => s.kind !== 'corner' && s.kind !== 'jump')
    .map(s => ({ edge: e.to, p0: s.p0, p1: s.p1 })));
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      if (segs[i].edge === segs[j].edge) continue;
      const a = segs[i], b = segs[j];
      const ah = Math.abs(a.p0.y - a.p1.y) < .01, bh = Math.abs(b.p0.y - b.p1.y) < .01;
      if (ah === bh) continue;
      const [h, v] = ah ? [a, b] : [b, a];
      const x = v.p0.x, y = h.p0.y;
      assert.ok(!(x > Math.min(h.p0.x, h.p1.x) + 1 && x < Math.max(h.p0.x, h.p1.x) - 1
        && y > Math.min(v.p0.y, v.p1.y) + 1 && y < Math.max(v.p0.y, v.p1.y) - 1),
      `sibling crossing between S->${h.edge} and S->${v.edge}`);
    }
  }
  const hY = (to) => fromS.find(e => e.to === to).segments.find(s => s.kind !== 'corner' && s.kind !== 'jump' && Math.abs(s.p0.y - s.p1.y) < .01).p0.y;
  assert.ok(hY('T') < hY('R'), `outer S->T (${hY('T')}) must nest above inner S->R (${hY('R')})`);
  assert.deepEqual(inspectDiagram(`flowchart TB\n${body}`, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] });
});

test('crowded diamond side ports stay within the narrowed slope window and stagger symmetric stubs', () => {
  const crowded = `T1 --> D{"Decide123"}\nT2 --> D\nT3 --> D\nD --> B1\nD --> B2\nD --> B3\nB1 --> R1 --> D\nB1 --> R2 --> D\nB2 --> R3 --> D\nB2 --> R4 --> D\nB3 --> R5 --> D\nB3 --> R6 --> D`;
  assert.deepEqual(inspectDiagram(`flowchart TB\n${crowded}`, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] });
  const stateChoice = `stateDiagram-v2
  [*] --> S0
  S0 --> S1
  S0 --> S3 : skip
  S1 --> S2
  S2 --> S3
  state S3 <<choice>>
  S3 --> S4
  S3 --> S5
  S4 --> S6
  S5 --> S6
  S6 --> [*]`;
  assert.deepEqual(inspectDiagram(stateChoice, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] });
});

test('subgraphs spanning intermediate ranks and cross-subgraph edges keep clear tracks', () => {
  const skipForeign = `flowchart TB
  A["Start"] --> B["Mid"] --> C["Next"]
  A --> D["End"]
  B --> D
  C -->|lbl| D
  subgraph S["Sub"]
    F1["F1"] --> F2["F2"]
  end`;
  assert.deepEqual(inspectDiagram(skipForeign, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] });
  const s2s = `flowchart TB
  S0["起点"]
  subgraph G1["网关服务"]
    A["入口"] --> B{"入口"}
    B -->|是| C["通知"]
    B -->|否| D["落库"]
  end
  subgraph G2["网关服务"]
    E["OK"] --> F["Worker"]
    E --> G["校验"]
    F --> H["重试"]
    G --> H
  end
  subgraph G3["风控核心层"]
    I["OK"] --> J["支付"]
  end
  S0 --> G1
  G1 -->|主路| G2
  G1 -->|旁路| G3
  G2 --> G3
  C --> E
  H --> S0`;
  assert.deepEqual(inspectDiagram(s2s, { width: 640, lang: 'zh' }), { diagnostics: [], geometry: [] });
});

// Geometric scene auditors for marker polygons, label occlusion, sibling crossings and jump arcs.
function polyOverlap(a, b, eps = .1) {
  const dot = ([x, y], [u, v]) => x * u + y * v;
  for (const pts of [a, b]) {
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const n = [-dy, dx];
      const pa = a.map(v => dot(n, v)), pb = b.map(v => dot(n, v));
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= eps * len) return false;
    }
  }
  return true;
}

function segHitsRect(p, q, r, pad = 0) {
  let lo = 0, hi = 1;
  const rx0 = r.x + pad, rx1 = r.x + r.w - pad, ry0 = r.y + pad, ry1 = r.y + r.h - pad;
  if (rx0 >= rx1 || ry0 >= ry1) return false;
  const dx = q[0] - p[0];
  if (Math.abs(dx) < 1e-8) { if (p[0] <= rx0 || p[0] >= rx1) return false; }
  else {
    const a = (rx0 - p[0]) / dx, b = (rx1 - p[0]) / dx;
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
    if (lo >= hi) return false;
  }
  const dy = q[1] - p[1];
  if (Math.abs(dy) < 1e-8) { if (p[1] <= ry0 || p[1] >= ry1) return false; }
  else {
    const a = (ry0 - p[1]) / dy, b = (ry1 - p[1]) / dy;
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
    if (lo >= hi) return false;
  }
  return lo < hi;
}

function cubicSample(p0, c1, c2, p1, t) {
  const u = 1 - t;
  return [
    u ** 3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p1[0],
    u ** 3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p1[1],
  ];
}

function inspectRenderedEdges(source, opts = { width: 800, compact: false, lang: 'en' }) {
  const res = diagram(source, opts);
  assert.ok(res.scene, `render failed: ${JSON.stringify(res.diagnostics)}`);
  const geometry = checkScene(res.scene, { source });
  const labels = [], arrows = [], edges = [];
  const visit = (el) => {
    if (!el || el.tag === 'defs') return;
    const m = el.meta, a = el.attrs || {};
    if (m?.kind === 'edge-label-group') {
      const rect = el.children?.find(c => c.tag === 'rect')?.attrs;
      if (rect) labels.push({
        id: `${m.from}->${m.to}`, from: m.from, to: m.to, edge: m.edge ?? null, x: rect.x, y: rect.y, w: rect.width, h: rect.height,
        box: [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x + rect.width, rect.y + rect.height], [rect.x, rect.y + rect.height]],
      });
    }
    if (m?.kind === 'edge' && el.tag === 'path' && a.d?.startsWith('M') && a.d.includes(' C')) {
      const [start, ...segs] = a.d.slice(1).split(' C').map(t => t.trim().split(/\s+/).map(Number));
      let p = start;
      const runs = [];
      for (const [x1, y1, x2, y2, x, y] of segs) {
        const q = [x, y];
        const axis = Math.abs(p[0] - x) < .01 ? 'v' : Math.abs(p[1] - y) < .01 ? 'h' : null;
        runs.push({ p, q, axis, ctrl: [[x1, y1], [x2, y2]] });
        p = q;
      }
      const id = `${m.from}->${m.to}`;
      edges.push({ id, from: m.from, to: m.to, edge: m.edge ?? null, runs });
      for (const isEnd of [false, true]) {
        const mark = a[isEnd ? 'marker-end' : 'marker-start'];
        if (!mark?.includes('graph-arrow') && !mark?.includes('graph-barb')) continue;
        const pt = isEnd ? p : start;
        const leg = runs.at(isEnd ? -1 : 0);
        const next = (isEnd ? [...leg.ctrl].reverse() : leg.ctrl).find(t => Math.hypot(t[0] - pt[0], t[1] - pt[1]) > .001) ?? (isEnd ? leg.p : leg.q);
        const len = Math.hypot(next[0] - pt[0], next[1] - pt[1]);
        if (!len) continue;
        const u = (next[0] - pt[0]) / len, v = (next[1] - pt[1]) / len;
        arrows.push({
          id: `${id}:${isEnd ? 'end' : 'start'}`, pt,
          box: [pt, [pt[0] + 8 * u - 4 * v, pt[1] + 8 * v + 4 * u], [pt[0] + 8 * u + 4 * v, pt[1] + 8 * v - 4 * u]],
        });
      }
    }
    for (const c of el.children || []) visit(c);
  };
  visit(res.scene);
  const arrowClashes = [], labelCoversArrow = [];
  for (let i = 0; i < arrows.length; i += 1) {
    for (let j = i + 1; j < arrows.length; j += 1) {
      if (Math.hypot(arrows[i].pt[0] - arrows[j].pt[0], arrows[i].pt[1] - arrows[j].pt[1]) < 19
        && polyOverlap(arrows[i].box, arrows[j].box, .1)) {
        arrowClashes.push([arrows[i].id, arrows[j].id]);
      }
    }
    for (const l of labels) {
      if (polyOverlap(arrows[i].box, l.box, 1.25)) labelCoversArrow.push([arrows[i].id, l.id]);
    }
  }
  // Check whether any opaque edge-label plate cuts across a non-host edge's path.
  const runHitsRect = (run, rect) => {
    if (run.axis) return segHitsRect(run.p, run.q, rect, 0.25);
    let prev = run.p;
    for (let k = 1; k <= 12; k += 1) {
      const next = cubicSample(run.p, run.ctrl[0], run.ctrl[1], run.q, k / 12);
      if (segHitsRect(prev, next, rect, 0.25)) return true;
      prev = next;
    }
    return false;
  };
  const pointToSegDist = (pt, p, q) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((pt[0] - p[0]) * dx + (pt[1] - p[1]) * dy) / l2)) : 0;
    return Math.hypot(pt[0] - (p[0] + t * dx), pt[1] - (p[1] + t * dy));
  };
  const pointToRunDist = (pt, run) => {
    if (run.axis) return pointToSegDist(pt, run.p, run.q);
    let best = Infinity, prev = run.p;
    for (let k = 1; k <= 24; k += 1) {
      const next = cubicSample(run.p, run.ctrl[0], run.ctrl[1], run.q, k / 24);
      const d = pointToSegDist(pt, prev, next);
      if (d < best) best = d;
      prev = next;
    }
    return best;
  };
  const pointToEdgeDist = (pt, edgeObj) => {
    let best = Infinity;
    for (const r of edgeObj.runs) {
      const d = pointToRunDist(pt, r);
      if (d < best) best = d;
    }
    return best;
  };
  const labelCutsOtherEdge = [], labelDetachedFromHost = [];
  for (const l of labels) {
    const center = [l.x + l.w / 2, l.y + l.h / 2];
    // Parallel edges and multiple self-loops can have identical endpoints. A closer
    // path is not evidence of ownership; only accept an unambiguous match.
    const hosts = edges.filter(e => e.from === l.from && e.to === l.to && e.edge === l.edge);
    const hostIdx = hosts.length === 1 ? edges.indexOf(hosts[0]) : -1;
    const hostDist = hostIdx >= 0 ? pointToEdgeDist(center, edges[hostIdx]) : Infinity;
    if (!(hostDist <= 2.5)) {
      labelDetachedFromHost.push({ id: l.id, center, distance: hostDist });
    }
    for (let ei = 0; ei < edges.length; ei += 1) {
      if (ei === hostIdx) continue;
      if (edges[ei].runs.some(r => runHitsRect(r, l))) {
        labelCutsOtherEdge.push([l.id, edges[ei].id]);
      }
    }
  }
  const orphanJumps = [];
  let jumpCount = 0;
  // Reconstruct pre-jump straight runs so crossing counts reflect true route topology, not jump decoration.
  const preJumpRuns = edges.map(() => []);
  for (let ei = 0; ei < edges.length; ei += 1) {
    const { id, runs } = edges[ei];
    const clean = preJumpRuns[ei];
    const pushClean = (seg) => {
      const prev = clean[clean.length - 1];
      if (prev && prev.axis && seg.axis === prev.axis
        && ((prev.axis === 'h' && Math.abs(prev.p[1] - seg.p[1]) < .05)
          || (prev.axis === 'v' && Math.abs(prev.p[0] - seg.p[0]) < .05))) {
        clean[clean.length - 1] = { p: prev.p, q: seg.q, axis: prev.axis };
      } else {
        clean.push(seg);
      }
    };
    for (let i = 0; i < runs.length; i += 1) {
      const a = runs[i], b = runs[i + 1];
      const isJumpPair = b && !a.axis && !b.axis && (() => {
        const dx1 = Math.abs(a.q[0] - a.p[0]), dy1 = Math.abs(a.q[1] - a.p[1]);
        const dx2 = Math.abs(b.q[0] - b.p[0]), dy2 = Math.abs(b.q[1] - b.p[1]);
        return (Math.abs(a.p[1] - b.q[1]) < .05 || Math.abs(a.p[0] - b.q[0]) < .05)
          && dx1 > 2 && dy1 > 2 && dx2 > 2 && dy2 > 2;
      })();
      if (isJumpPair) {
        jumpCount += 1;
        const horizJump = Math.abs(a.p[1] - b.q[1]) < .05;
        const cx = (a.p[0] + b.q[0]) / 2, cy = (a.p[1] + b.q[1]) / 2;
        const hasOther = edges.some((other, ej) => ej !== ei && other.runs.some(r => {
          if (horizJump && r.axis === 'v') {
            return Math.abs(r.p[0] - cx) < 6 && cy > Math.min(r.p[1], r.q[1]) - 2 && cy < Math.max(r.p[1], r.q[1]) + 2;
          }
          if (!horizJump && r.axis === 'h') {
            return Math.abs(r.p[1] - cy) < 6 && cx > Math.min(r.p[0], r.q[0]) - 2 && cx < Math.max(r.p[0], r.q[0]) + 2;
          }
          return false;
        }));
        if (!hasOther) orphanJumps.push({ id, x: cx, y: cy });
        pushClean({ p: a.p, q: b.q, axis: horizJump ? 'h' : 'v' });
        i += 1;
        continue;
      }
      if (a.axis) pushClean({ p: a.p, q: a.q, axis: a.axis });
    }
  }
  const sameSourceCrosses = [], sameTargetCrosses = [], otherCrosses = [], selfCrosses = [];
  for (let i = 0; i < edges.length; i += 1) {
    for (let a = 0; a < preJumpRuns[i].length; a += 1) {
      for (let b = a + 2; b < preJumpRuns[i].length; b += 1) {
        const ra = preJumpRuns[i][a], rb = preJumpRuns[i][b];
        if (ra.axis === rb.axis) continue;
        const [h, v] = ra.axis === 'h' ? [ra, rb] : [rb, ra];
        const x = v.p[0], y = h.p[1];
        if (x > Math.min(h.p[0], h.q[0]) + .1 && x < Math.max(h.p[0], h.q[0]) - .1
          && y > Math.min(v.p[1], v.q[1]) + .1 && y < Math.max(v.p[1], v.q[1]) - .1) {
          selfCrosses.push([edges[i].id, x, y]);
        }
      }
    }
    for (let j = i + 1; j < edges.length; j += 1) {
      for (const ra of preJumpRuns[i]) {
        for (const rb of preJumpRuns[j]) {
          if (ra.axis === rb.axis) continue;
          const [h, v] = ra.axis === 'h' ? [ra, rb] : [rb, ra];
          const x = v.p[0], y = h.p[1];
          if (x > Math.min(h.p[0], h.q[0]) + .1 && x < Math.max(h.p[0], h.q[0]) - .1
            && y > Math.min(v.p[1], v.q[1]) + .1 && y < Math.max(v.p[1], v.q[1]) - .1) {
            const entry = [edges[i].id, edges[j].id, x, y, edges[i].from, edges[j].from, edges[i].to, edges[j].to];
            if (edges[i].from === edges[j].from) sameSourceCrosses.push(entry);
            else if (edges[i].to === edges[j].to) sameTargetCrosses.push(entry);
            else otherCrosses.push(entry);
          }
        }
      }
    }
  }
  const siblingCrosses = (fromId) => sameSourceCrosses
    .filter(e => e[4] === fromId && e[5] === fromId)
    .map(e => e.slice(0, 4));
  return {
    geometry, arrowClashes, labelCoversArrow, labelCutsOtherEdge, labelDetachedFromHost, selfCrosses,
    orphanJumps, jumpCount, sameSourceCrosses, sameTargetCrosses, otherCrosses, siblingCrosses,
    labels, labelCount: labels.length, edges,
    platesPerLabel: labels.map(l => edges.filter(e => e.runs.some(r => runHitsRect(r, l))).length),
  };
}

const loopCrossings = r => {
  const loops = new Set(r.edges.filter(e => e.from === e.to).map(e => e.id));
  return [...r.sameSourceCrosses, ...r.sameTargetCrosses, ...r.otherCrosses].filter(([a, b]) => loops.has(a) !== loops.has(b));
};

// A self-loop label belongs in the middle of the outer run. On a leg it hides the turn and
// leaves stray fragments, which none of the checks against *other* elements can see.
function misplacedLoopLabels(result, direction) {
  const across = direction === 'LR' || direction === 'RL' ? 1 : 0, along = 1 - across;
  return result.labels.filter(l => l.from === l.to).flatMap(l => {
    const hosts = result.edges.filter(e => e.from === l.from && e.to === l.to && e.edge === l.edge);
    assert.equal(hosts.length, 1, l.id);
    const { runs } = hosts[0], start = runs[0].p, end = runs.at(-1).q;
    const outer = Math.max(...runs.flatMap(run => [run.p[across], run.q[across]]));
    const at = [l.x, l.y], size = [l.w, l.h];
    const drift = Math.abs(at[along] + size[along] / 2 - (start[along] + end[along]) / 2);
    const lift = Math.abs(at[across] + size[across] / 2 - outer);
    // Both legs must show a whole 8px arrowhead before they reach the plate.
    const leg = at[across] - Math.max(start[across], end[across]);
    return drift > .5 || lift > .5 || leg < 9 ? [{ id: l.id, drift, lift, leg }] : [];
  });
}

test('edge labels never occlude arrowheads or non-host edges', () => {
  const cases = [
    ['flowchart TB\nA --> B\nB -->|x| C\nA --> D\nA --> C', { width: 800, compact: false, lang: 'en' }],
    ['flowchart BT\nA --> B\nB -->|x| C\nA --> D\nA --> C', { width: 800, compact: false, lang: 'en' }],
    ['flowchart RL\nC{x}\nA --> B\nB --> C\nC --> D\nA --> E\nB --> F\nD --> G\nF --> G\nB -->|x| D\nD --> F', { width: 800, compact: false, lang: 'en' }],
    ['flowchart BT\nF{FFFFFFFFF}\nG{x}\nI{I}\nC --> D\nC --> F\nC --> G\nC --> H\nC --> I\nE --> F\nE -->|test| G\nF --> H', { width: 1200, compact: true, lang: 'en' }],
    ['flowchart BT\nF{FFFFFFFFF}\nG{x}\nI{I}\nC --> D\nC --> F\nC --> G\nC --> H\nC --> I\nE --> F\nE -->|test| G\nF --> H', { width: 800, compact: true, lang: 'en' }],
    ['flowchart BT\nA --> B\nB --> C\nA --> D\nA --> E\nE --> F\nB --> E\nE -->|长长的分支标签| B\nE --> A\nB --> B\nD --> A', { width: 800, compact: false, lang: 'en' }],
    ['flowchart BT\nA --> B\nB --> C\nA --> D\nA --> E\nE --> F\nB --> E\nE -->|长长的分支标签| B\nE --> A\nB --> B\nD --> A', { width: 800, compact: true, lang: 'en' }],
    ['flowchart BT\nA\nB\nC\nD\nE\nA --> B\nB -->|Not allowed| C\nA --> D\nD -->|长长的分支标签| E\nD <--> C', { width: 480, compact: false, lang: 'en' }],
  ];
  for (const [src, opts] of cases) {
    const r = inspectRenderedEdges(src, opts);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.labelCoversArrow, [], src);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
    assert.deepEqual(r.labelDetachedFromHost, [], src);
    assert.deepEqual(r.selfCrosses, [], src);
  }
});

test('long return labels leave the forward track visible without moving to a remote bend', () => {
  for (const dir of ['TB', 'BT']) for (const compact of [false, true]) {
    const src = `flowchart ${dir}\nA --> B\nB -->|long operation retry| A\nB -->|retry| B`;
    const r = inspectRenderedEdges(src, { width: 640, compact, lang: 'en' });
    assert.equal(r.labelCount, 2);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
    assert.deepEqual(r.labelDetachedFromHost, [], src);
    assert.deepEqual(r.labelCoversArrow, [], src);
    assert.deepEqual(r.geometry, [], src);
    assert.equal(r.edges.find(e => e.from === 'A').runs.length, 1, src);
  }
});

test('card labels have a clear track even when ordinary label placement runs out of space', () => {
  const src = `classDiagram
direction BT
class N0 {
+String name
+run() void
}
N0 --> N1
N0 --> N2
N2 --> N3 : 请求重新发送
N1 --> N4
N4 --> N5 : x
N2 --> N6 : recheck
N3 --> N0 : x
N4 --> N3
N4 --> N6
N3 --> N3 : No
N0 --> N0 : No
N0 --> N0 : recheck`;
  const r = inspectRenderedEdges(src, { width: 360, compact: true, lang: 'en' });
  assert.equal(r.labelCount, 7);
  assert.deepEqual(r.platesPerLabel, Array(7).fill(1));
  assert.deepEqual(r.geometry, []);
});

test('crowded exits keep distinct tracks for parallel edges and their arrows', () => {
  for (const dir of ['LR', 'RL']) {
    const src = `flowchart ${dir}\nA\nB\nC\nD\nE\nA --> B\nA --> C\nC --> D\nC -->|ok| E\nA --> D\nB --> D\nA --> C\nA --> C\nA <-->|Not allowed| D`;
    const r = inspectRenderedEdges(src, { width: 1200, compact: true, lang: 'en' });
    assert.equal(r.edges.length, 9);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.arrowClashes, [], src);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
    assert.deepEqual(r.sameSourceCrosses, [], src);
  }
});

// The first clear detour has ten crossings. Restoring the underlying runs before
// comparing alternatives keeps the original three without merging parallel edges.
test('repairing a busy fan does not spend seven avoidable crossings', () => {
  const src = `flowchart RL
A
B
C
D
E
F
G
H
I
A -->|是| B
B <--> C
B <--> D
A -->|Not allowed| E
E --> F
F -->|是| G
F --> H
A --> I
B --> D
A --> D
B --> C
B <--> C
A --> D
A --> D
A --> C
A -->|通过校验| D
B --> C`;
  const r = inspectRenderedEdges(src, { width: 1200, compact: false, lang: 'en' });
  assert.equal(r.edges.length, 17);
  assert.deepEqual(r.geometry, []);
  assert.deepEqual(r.orphanJumps, []);
  assert.deepEqual(r.arrowClashes, []);
  assert.deepEqual(r.labelCutsOtherEdge, []);
  assert.ok(r.sameSourceCrosses.length + r.sameTargetCrosses.length + r.otherCrosses.length <= 3);
});

test('a different repair order can separate congested diamond arrivals', () => {
  const src = `flowchart RL
A{A}
B[B]
C[C]
D(D)
E[开始测试]
F[process]
G[G]
H[步骤名称]
A <--> B
A <-->|ok| C
A --> D
A -->|是| E
A <-->|test| F
A --> G
A --> H
C -->|长长的分支标签| A
B --> D
D -->|通过校验| A
F --> A
B --> A
G --> A`;
  const r = inspectRenderedEdges(src, { width: 640, compact: false, lang: 'en' });
  assert.equal(r.edges.length, 13);
  assert.deepEqual(r.geometry, []);
  assert.deepEqual(r.arrowClashes, []);
  assert.deepEqual(r.labelCutsOtherEdge, []);
});

test('a crowded fork can move its external caption out of an incoming arrow', () => {
  const src = 'flowchart TB\nA@{shape: doc, label: "Task"}\nB[B]\nC@{shape: fork, label: "A"}\nD@{shape: fork, label: "Next step"}\nE@{shape: hex, label: "A"}\nA --> B\nB --> C\nB -->|retry| D\nC <--> E\nA --> C\nD --> E\nD --> B\nD <-->|test| A';
  const r = inspectRenderedEdges(src, { width: 480, compact: true, lang: 'en' });
  assert.deepEqual(r.geometry, []);
  assert.deepEqual(r.arrowClashes, []);
});

test('a loop on a slanted bolt clears a neighbouring stem even inside the padded glyph box', () => {
  const src = 'flowchart TB\nB@{shape: bolt, label: "Step"}\nA -->|recheck| B\nB --> C\nB -->|No| B';
  const r = inspectRenderedEdges(src, { width: 240, compact: false, lang: 'en' });
  assert.deepEqual(loopCrossings(r), []);
  assert.deepEqual(misplacedLoopLabels(r, 'TB'), []);
  assert.deepEqual(r.geometry, []);
});

test('an outside track separates long transfers between two occupied frames', () => {
  const src = `flowchart BT
subgraph G1
A[process]
B(B)
C{C}
D{D}
E(process)
F[开始测试]
G[process]
end
subgraph G2
H(H)
I(IIIIIIIII)
end
A <--> B
A --> C
C --> D
B --> E
A --> F
C --> G
B --> H
F --> I
F -->|是| D
A --> I
B --> I
E --> C
A --> H
G --> I`;
  const r = inspectRenderedEdges(src, { width: 360, compact: true, lang: 'en' });
  assert.equal(r.edges.length, 14);
  assert.equal(r.labelCount, 1);
  assert.deepEqual(r.geometry, []);
  assert.deepEqual(r.labelCutsOtherEdge, []);
  assert.deepEqual(r.labelDetachedFromHost, []);
  assert.deepEqual(r.orphanJumps, []);
});

test.each(['TB', 'BT', 'LR', 'RL'])('bidirectional stems on a fixed glyph stay clear of both loop legs (%s)', dir => {
  const src = `flowchart ${dir}
A@{shape: bolt, label: "Step"}
A --> B
A -->|cancel operation| C
B --> D
A <-->|recheck| E
A <--> B
A <--> B
A <-->|long operation retry| A`;
  const r = inspectRenderedEdges(src, { width: 240, compact: true, lang: 'en' });
  assert.equal(r.edges.length, 7);
  assert.deepEqual(r.geometry, []);
  assert.deepEqual(loopCrossings(r), []);
  assert.deepEqual(misplacedLoopLabels(r, dir), []);
  assert.deepEqual(r.arrowClashes, []);
  assert.deepEqual(r.labelCutsOtherEdge, []);
});

test('state transitions with no clear label position reroute rather than hiding another transition', () => {
  const bodies = [
    'state Group {\nN0\nN1\nN2\nN0 --> N1 : 请求重新发送\nN0 --> N2\n}\nN0 --> N3\nN3 --> N4\nN2 --> N5\nN5 --> N2\nN1 --> N5 : recheck\nN5 --> N5\nN4 --> N4 : retry',
    '[*] --> N0\nN0 --> N1\nN0 --> N2\nN0 --> N3\nN2 --> N4\nN4 --> N5 : x\nN1 --> N6\nN0 --> N6\nN1 --> N3 : long operation retry\nN0 --> N0 : retry\nN3 --> N3 : No',
  ];
  for (const dir of ['TB', 'BT']) for (const body of bodies) {
    const src = `stateDiagram-v2\ndirection ${dir}\n${body}`;
    const r = inspectRenderedEdges(src, { width: 640, compact: true, lang: 'en' });
    assert.equal(r.labelCount, body.split(' : ').length - 1, src);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
    assert.deepEqual(r.labelDetachedFromHost, [], src);
    assert.deepEqual(r.labelCoversArrow, [], src);
    assert.deepEqual(r.geometry, [], src);
  }
});

test('rerouted edge labels stay attached to their host path across directions and 3-node loop variants', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const tiny = `flowchart ${dir}\nA --> B\nB --> E\nE -->|x| B\nE --> A`;
    for (const compact of [false, true]) {
      const r = inspectRenderedEdges(tiny, { width: 800, compact, lang: 'en' });
      assert.equal(r.labelCount, 1, `${dir}/${compact} tiny must retain label`);
      assert.deepEqual(r.geometry, [], `${dir}/${compact} tiny`);
      assert.deepEqual(r.labelDetachedFromHost, [], `${dir}/${compact} tiny`);
      assert.deepEqual(r.labelCoversArrow, [], `${dir}/${compact} tiny`);
      assert.deepEqual(r.labelCutsOtherEdge, [], `${dir}/${compact} tiny`);
    }
  }
  // Representative detached-label cases from the 20 random counterexamples (incl. d33017-8, -118, -285, -1509).
  const detachedSamples = [
    ['flowchart BT\nA(AAAAAAAAA)\nB[B]\nC[C]\nD[process]\nE[开始测试]\nF[F]\nG[G]\nH[H]\nA --> B\nA -->|test| C\nA --> D\nA -->|ok| E\nA --> F\nA -->|通过校验| G\nA --> H\nG --> A\nC --> A\nE -->|Not allowed| A\nB --> A\nD --> A\nH --> A', { width: 480, compact: true, lang: 'en' }, 4],
    ['flowchart TB\nA\nB\nC\nD\nE\nF\nA --> B\nB --> C\nB --> D\nD --> E\nE -->|Not allowed| F\nE -->|通过校验| D\nE --> A\nA --> E', { width: 480, compact: false, lang: 'en' }, 2],
    ['flowchart RL\nA[A]\nB[B]\nC{C}\nD{DDDDDDDDD}\nA --> B\nB --> C\nC <--> D\nC -->|test| B\nD -->|test| C', { width: 640, compact: false, lang: 'en' }, 2],
    ['flowchart TB\nA(开始测试)\nB[开始测试]\nC[process]\nD{D}\nA --> B\nB --> C\nC --> D\nC -->|通过校验| B\nD --> C\nB --> A\nC --> A', { width: 480, compact: true, lang: 'en' }, 1],
  ];
  for (const [src, opts, wantLabels] of detachedSamples) {
    const r = inspectRenderedEdges(src, opts);
    assert.equal(r.labelCount, wantLabels, src);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.labelDetachedFromHost, [], src);
    assert.deepEqual(r.labelCoversArrow, [], src);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
  }
});

test('LR/RL self-loop labels stay horizontal, attached, and clear of arrows and adjacent edges', () => {
  for (const dir of ['LR', 'RL']) {
    const min617 = `flowchart ${dir}\nA --> C\nD --> F\nF --> C\nD --> C\nF <-->|retry| F`;
    for (const compact of [false, true]) {
      const r = inspectRenderedEdges(min617, { width: 800, compact, lang: 'en' });
      assert.equal(r.labelCount, 1, `${dir}/${compact} min617`);
      assert.ok(r.labels[0].w > r.labels[0].h, 'retry must have a horizontal plate');
      assert.deepEqual(r.geometry, [], `${dir}/${compact} min617`);
      assert.deepEqual(r.labelDetachedFromHost, [], `${dir}/${compact} min617`);
      assert.deepEqual(r.labelCoversArrow, [], `${dir}/${compact} min617`);
      assert.deepEqual(r.labelCutsOtherEdge, [], `${dir}/${compact} min617`);
    }
  }
  const full617 = 'flowchart RL\nA(开始测试)\nB[process]\nC[C]\nD[步骤名称]\nE[E]\nF[FFFFFFFFF]\nG[G]\nH{H}\nA --> B\nA --> C\nA -->|test| D\nD --> E\nD -->|retry| F\nE -->|ok| G\nB -->|Not allowed| H\nG --> D\nF -->|通过校验| C\nG --> G\nD --> C\nC --> H\nH --> G\nF <-->|retry| F';
  const rFull = inspectRenderedEdges(full617, { width: 320, compact: false, lang: 'en' });
  assert.equal(rFull.labelCount, 6);
  assert.deepEqual(rFull.geometry, []);
  assert.deepEqual(rFull.labelDetachedFromHost, []);
  assert.deepEqual(rFull.labelCoversArrow, []);
  assert.deepEqual(rFull.labelCutsOtherEdge, []);
});

test('self-loop footprints reserve space for adjacent nodes during rank alignment', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    for (const [body, count] of [
      ['A --> B\nB --> C\nB --> D\nC -->|再试一次| C\nC --> C', 1],
      ['A -->|retry operation| A\nA -->|cancel operation| A\nB', 2],
    ]) {
      const src = `flowchart ${dir}\n${body}`;
      const r = inspectRenderedEdges(src);
      assert.equal(r.labelCount, count, src);
      assert.deepEqual(r.geometry, [], src);
      assert.deepEqual(r.labelDetachedFromHost, [], src);
      assert.deepEqual(r.labelCutsOtherEdge, [], src);
      assert.deepEqual(r.labelCoversArrow, [], src);
    }
  }
});

test('a self-loop label stays centered on the outer run even when it is wider than the loop', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    for (const src of [
      `flowchart ${dir}\nA --> B\nB -->|retry| B`,
      `flowchart ${dir}\nA --> B\nB -->|recheck| B`,
      `flowchart ${dir}\nA --> B\nB <-->|cancel operation| B\nB --> C`,
      `flowchart ${dir}\nA((A)) --> B((B))\nB -->|cancel operation| B`,
      `flowchart ${dir}\nA --> B{ok?}\nB -->|try again| B\nB --> C`,
      `stateDiagram-v2\ndirection ${dir}\n[*] --> Idle\nIdle --> Busy : start\nBusy --> Busy : retry later\nBusy --> Idle : done`,
    ]) {
      for (const compact of [false, true]) {
        const r = inspectRenderedEdges(src, { width: 800, compact, lang: 'en' });
        assert.deepEqual(misplacedLoopLabels(r, dir), [], `${compact} ${src}`);
        assert.deepEqual(r.geometry, [], src);
        assert.deepEqual(r.labelCoversArrow, [], src);
        assert.deepEqual(r.labelCutsOtherEdge, [], src);
      }
    }
  }
});

test('ordinary edges go around a self-loop instead of using a port between its legs', () => {
  for (const dir of ['LR', 'RL']) {
    for (const body of [
      'A --> B\nA <--> C\nB <--> C\nC <-->|long operation retry| C',
      'A --> B\nA -->|重置| C\nA <--> C\nC <--> B\nB -->|cancel operation| B',
      'A --> B\nB --> C\nB <-->|long operation retry| A\nB --> A\nB <-->|No| B',
      'A <--> B\nA --> C\nB --> D\nA -->|long operation retry| C\nA <-->|cancel operation| A',
      // Curved outlines: the wide loop reaches the ports of the facing side.
      'B@{shape: cloud, label: "Step"}\nA --> B\nA --> B\nB -->|请求重新发送| B',
      'A@{shape: circle, label: "Step"}\nA --> B\nA --> B\nA -->|cancel operation| A',
      'A@{shape: circle, label: "Step"}\nA -->|long operation retry| B\nA <--> B\nA -->|recheck| A',
    ]) {
      const src = `flowchart ${dir}\n${body}`;
      const r = inspectRenderedEdges(src);
      assert.deepEqual(loopCrossings(r), [], src);
      assert.deepEqual(misplacedLoopLabels(r, dir), [], src);
      assert.deepEqual(r.arrowClashes, [], src);
      assert.deepEqual(r.geometry, [], src);
      assert.deepEqual(r.labelDetachedFromHost, [], src);
      assert.deepEqual(r.labelCutsOtherEdge, [], src);
      assert.deepEqual(r.labelCoversArrow, [], src);
    }
  }
});

test('a self-loop label wider than its node reserves rank space instead of blocking adjacent tracks', () => {
  for (const dir of ['LR', 'RL']) {
    for (const [body, from, to] of [
      ['A --> B\nA <--> C\nB <--> C\nC <-->|long operation retry| C', 'B', 'C'],
      ['A --> B\nA -->|重置| C\nA <--> C\nC <--> B\nB -->|cancel operation| B', 'C', 'B'],
      ['A <--> B\nA --> C\nB --> D\nA -->|long operation retry| C\nA <-->|cancel operation| A', 'A', 'C'],
    ]) {
      const src = `flowchart ${dir}\n${body}`;
      const r = inspectRenderedEdges(src);
      // Adjacent ranks connect through the gap between them, never over the top of either node.
      const step = dir === 'LR' ? 1 : -1;
      for (const e of r.edges.filter(e => e.from === from && e.to === to)) {
        const { p, q } = e.runs[0], last = e.runs.at(-1);
        assert.ok(step * (q[0] - p[0]) > 0 && step * (last.q[0] - last.p[0]) > 0, `${src}\n${JSON.stringify(e.runs.map(run => run.q))}`);
      }
      assert.deepEqual(loopCrossings(r), [], src);
      assert.deepEqual(r.geometry, [], src);
    }
  }
});

test('a self-loop and its label stay inside the subgraph that owns the node', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    for (const body of ['A --> B\nB -->|cancel operation| B', 'A -->|long operation| A', 'A --> B\nA -->|x| A\nA -->|retry| A']) {
      for (const compact of [false, true]) {
        const src = `flowchart ${dir}\nsubgraph G\n${body}\nend\nA --> C`;
        const options = { width: 800, compact, lang: 'en' };
        const r = inspectRenderedEdges(src, options);
        let frame = null;
        const visit = el => {
          if (el?.meta?.kind === 'frame') frame = el.children.find(c => c.tag === 'rect').attrs;
          for (const c of el?.children || []) visit(c);
        };
        visit(diagram(src, options).scene);
        assert.ok(frame, src);
        const points = [...r.labels.flatMap(l => l.box), ...r.edges.filter(e => e.from === e.to).flatMap(e => e.runs.flatMap(run => [run.p, run.q]))];
        assert.ok(points.length > 8, src);
        for (const [x, y] of points) {
          assert.ok(x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height, `${src}\n${[x, y]} ${JSON.stringify(frame)}`);
        }
        assert.deepEqual(misplacedLoopLabels(r, dir), [], src);
      }
    }
  }
});

test('a self-loop outside a subgraph stays clear of its frame', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    for (const body of [
      'subgraph G\nsubgraph H\nN0\nend\nN1\nN2\nend\nN0 --> N1\nN1 <-->|请求重新发送| N2\nN1 -->|recheck| N4\nN4 --> N0\nN4 -->|retry| N4',
      'subgraph G\nsubgraph H\nN1\nend\nN2\nN4\nend\nN1 -->|cancel operation| N2\nN2 -->|x| N4\nN2 -->|请求重新发送| N6\nN6 --> N1\nN6 --> N6',
    ]) {
      for (const compact of [false, true]) {
        const src = `flowchart ${dir}\n${body}`;
        const r = inspectRenderedEdges(src, { width: 800, compact, lang: 'en' });
        assert.deepEqual(r.geometry, [], src);
        assert.deepEqual(misplacedLoopLabels(r, dir), [], src);
      }
    }
  }
});

test('a self-loop owned by a subgraph or composite state renders like one owned by a node', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    // A composite state always lays out its own content top-down.
    for (const [src, inner, owners] of [
      [`stateDiagram-v2\ndirection ${dir}\n[*] --> Group\nstate Group {\nA --> B\nB --> B : retry\n}\nGroup --> Group : again\nGroup --> Done`, 'TB', ['B', 'Group']],
      [`flowchart ${dir}\nsubgraph Group\nA --> B\nB -->|cancel operation| B\nend\nGroup -->|retry| Group\nGroup --> C\nC -->|x| C`, dir, ['B', 'C', 'Group']],
    ]) {
      for (const compact of [false, true]) {
        const r = inspectRenderedEdges(src, { width: 800, compact, lang: 'en' });
        assert.deepEqual(r.geometry, [], src);
        assert.deepEqual(loopCrossings(r), [], src);
        assert.deepEqual(r.edges.filter(e => e.from === e.to).map(e => e.from).sort(), owners, src);
        assert.deepEqual(r.labels.map(l => l.from).sort(), owners, src);
        assert.deepEqual(misplacedLoopLabels({ ...r, labels: r.labels.filter(l => l.from !== 'B') }, dir), [], src);
        assert.deepEqual(misplacedLoopLabels({ ...r, labels: r.labels.filter(l => l.from === 'B') }, inner), [], src);
        assert.deepEqual(r.labelCutsOtherEdge, [], src);
      }
    }
  }
});

test('class cards make room for nested self-loops', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const src = `classDiagram\ndirection ${dir}\nNode --> Node : parent node\nNode --> Node : child nodes\nNode --> Node : x\nNode --> Leaf`;
    const r = inspectRenderedEdges(src);
    assert.equal(r.labelCount, 3, src);
    // Class edges carry no id, but every plate must still touch its own path only.
    assert.deepEqual(r.platesPerLabel, [1, 1, 1], src);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.sameSourceCrosses, [], src);
  }
});

test('nested self-loops pair their ports in opposite order and never cut a sibling label', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    for (const labels of [['x', 'y'], ['retry', 'cancel', 'reset']]) {
      const src = `flowchart ${dir}\n${labels.map(label => `A <-->|${label}| A`).join('\n')}`;
      const r = inspectRenderedEdges(src);
      assert.equal(r.labelCount, labels.length, src);
      assert.equal(new Set(r.labels.map(l => l.edge)).size, labels.length, src);
      assert.deepEqual(misplacedLoopLabels(r, dir), [], src);
      assert.deepEqual(r.labelCutsOtherEdge, [], src);
      assert.deepEqual(r.sameSourceCrosses, [], src);
      assert.deepEqual(r.arrowClashes, [], src);
      assert.deepEqual(r.geometry, [], src);
      assert.deepEqual(r.labelDetachedFromHost, [], src);
      assert.deepEqual(r.labelCoversArrow, [], src);
    }
  }
});

test('a fixed self-loop marker participates in screening bidirectional edges on a curved outline', () => {
  for (const dir of ['LR', 'RL']) {
    for (const body of [
      'C@{shape: cloud, label: "x"}\nA --> B\nC <--> D\nC --> A\nC -->|cancelled| C',
      'A@{shape: cloud, label: "x"}\nA --> B\nA <--> C\nC --> D\nA --> E\nD --> E\nA -->|cancel operation| A',
    ]) {
      const src = `flowchart ${dir}\n${body}`;
      const r = inspectRenderedEdges(src);
      assert.deepEqual(r.arrowClashes, [], src);
      assert.deepEqual(r.sameSourceCrosses, [], src);
      assert.deepEqual(misplacedLoopLabels(r, dir), [], src);
      assert.deepEqual(r.geometry, [], src);
      assert.equal(r.labelCount, 1, src);
      assert.deepEqual(r.labelDetachedFromHost, [], src);
      assert.deepEqual(r.labelCutsOtherEdge, [], src);
      assert.deepEqual(r.labelCoversArrow, [], src);
    }
  }
});

test('unified 0.1px SAT arrow threshold eliminates subtle bolt start-arrow grazes', () => {
  for (const dir of ['TB', 'BT']) {
    const min260 = `flowchart ${dir}\nA@{shape: bolt, label: "x"}\nA --> B\nA <--> C\nA --> D\nA <--> E\nD --> F\nF --> G\nC --> H\nA --> F`;
    for (const compact of [false, true]) {
      const r = inspectRenderedEdges(min260, { width: 800, compact, lang: 'en' });
      assert.deepEqual(r.geometry, [], `${dir}/${compact} min260`);
      assert.deepEqual(r.arrowClashes, [], `${dir}/${compact} min260`);
    }
  }
  const full260 = 'flowchart BT\nA@{shape: bolt, label: "Next step"}\nB[B]\nC[process]\nD{D}\nE@{shape: bolt, label: "Next step"}\nF@{shape: doc, label: "Next step"}\nG[G]\nH@{shape: stadium, label: "A"}\nA -->|长长的分支标签| B\nA <--> C\nA --> D\nA <-->|是| E\nD <--> F\nF --> G\nB -->|test| H\nC -->|retry| H\nE <--> H\nA -->|通过校验| F\nB <--> D\nH --> C';
  const rFull = inspectRenderedEdges(full260, { width: 320, compact: false, lang: 'en' });
  assert.deepEqual(rFull.geometry, []);
  assert.deepEqual(rFull.arrowClashes, []);
  assert.deepEqual(rFull.labelDetachedFromHost, []);
});

test('fixed-glyph fork fan-in keeps clamped arrival arrows separated in TB and BT', () => {
  for (const dir of ['TB', 'BT']) {
    const fork2 = `flowchart ${dir}\nF@{shape: fork, label: "x"}\nB{x}\nC --> D\nA --> F\nB -->|x| F\nD --> F`;
    const fork0 = `flowchart ${dir}\nF@{shape: fork, label: "x"}\nB --> C\nA --> D\nA --> F\nB --> F\nC -->|长长的分支标签| F\nD --> F`;
    for (const src of [fork2, fork0]) {
      for (const compact of [false, true]) {
        const r = inspectRenderedEdges(src, { width: 800, compact, lang: 'en' });
        assert.deepEqual(r.geometry, [], `${dir}/${compact}: ${src}`);
        assert.deepEqual(r.arrowClashes, [], `${dir}/${compact}: ${src}`);
      }
    }
  }
});

test('arrow triangles from different directions and dense parallel fan-out stay clean without 0.5.2 regressions', () => {
  const cases = [
    // d33017-6 (near-parallel fan-out)
    ['flowchart LR\nA --> B\nA --> D\nC --> E\nE --> F\nB --> G\nB --> H\nH --> I\nA --> D\nA --> D\nB --> C\nB --> D\nB --> D\nB --> D\nB --> C', { width: 800, compact: false, lang: 'en' }],
    ['flowchart LR\nA\nB\nC\nD\nE\nF\nG\nH\nI\nA --> B\nA <--> C\nA --> D\nC --> E\nE --> F\nB -->|test| G\nB --> H\nH -->|retry| I\nA -->|通过校验| D\nA --> D\nB --> C\nB <--> D\nB --> D\nA -->|test| C\nB --> D\nB --> C', { width: 240, compact: false, lang: 'en' }],
    // d33017-198 (packed bidirectional start arrows)
    ['flowchart RL\nA --> B\nA --> C\nB --> D\nB --> F\nA --> C\nB <-->|x| C\nB --> D\nB --> C\nA --> C\nB <--> C', { width: 800, compact: false, lang: 'en' }],
    ['flowchart RL\nA\nB\nC\nD\nE\nF\nG\nA --> B\nA --> C\nB --> D\nC -->|test| E\nB --> F\nD <--> G\nA -->|Not allowed| C\nB <-->|test| C\nB --> D\nB --> C\nA -->|是| C\nB <--> C', { width: 360, compact: false, lang: 'en' }],
    // d33017-1044 & d33017-1386 (perpendicular diamond arrival arrow triangle overlap)
    ['flowchart TB\nA{A}\nA --> B\nA --> C\nA --> D\nA --> E\nA --> F\nA --> G\nC --> A\nD --> A\nB --> A\nG --> A', { width: 800, compact: false, lang: 'en' }],
    ['flowchart TB\nA{A}\nB(B)\nC(CCCCCCCCC)\nD[process]\nE[E]\nF[F]\nG[G]\nA --> B\nA --> C\nA -->|通过校验| D\nA --> E\nA --> F\nA --> G\nC -->|通过校验| A\nD --> A\nB --> A\nG -->|test| A', { width: 480, compact: false, lang: 'en' }],
    ['flowchart LR\nA{A}\nA --> B\nA --> C\nA --> D\nA --> E\nA --> F\nA --> G\nA --> H\nE --> A\nF --> A\nB --> A\nG --> A\nH --> A', { width: 800, compact: false, lang: 'en' }],
    ['flowchart LR\nA{A}\nB[B]\nC[步骤名称]\nD(process)\nE[E]\nF{步骤名称}\nG[GGGGGGGGG]\nH{开始测试}\nA -->|长长的分支标签| B\nA --> C\nA --> D\nA <--> E\nA <-->|通过校验| F\nA -->|ok| G\nA --> H\nE --> A\nF <-->|Not allowed| A\nB -->|是| A\nG <--> A\nH <--> A', { width: 240, compact: false, lang: 'en' }],
    // shape #505 (fork fan-in with compact)
    ['flowchart TB\nD{process}\nF@{shape: fork, label: "A"}\nH@{shape: flip-tri, label: "x"}\nB --> C\nC --> D\nB --> E\nC -->|长长的分支标签| F\nB --> G\nE --> H\nD -->|是| F\nH --> F\nG --> E\nD --> G', { width: 480, compact: true, lang: 'en' }],
    ['flowchart TB\nA@{shape: stadium, label: "Task"}\nB@{shape: hex, label: "A"}\nC@{shape: rounded, label: "Task"}\nD{process}\nE[EEEEEEEEE]\nF@{shape: fork, label: "A"}\nG{G}\nH@{shape: flip-tri, label: "Next step"}\nA <--> B\nB -->|长长的分支标签| C\nC --> D\nB --> E\nC -->|长长的分支标签| F\nB -->|Not allowed| G\nE <-->|ok| H\nD -->|是| F\nA --> C\nB -->|retry| D\nH --> F\nG -->|是| E\nD <-->|test| G', { width: 480, compact: true, lang: 'en' }],
    // nested #508 (frame-edge graph near-parallel non-frame edges)
    ['flowchart LR\nsubgraph G1\nA\nB\nC\nD\nend\nsubgraph G2\nE\nF\nG{G}\nH\nI\nend\nG1 --> G2\nA --> B\nB --> C\nA --> D\nD -->|x| E\nE --> F\nB --> I\nA --> E\nD --> I\nG --> I\nC --> D\nF --> A', { width: 800, compact: false, lang: 'en' }],
    ['flowchart LR\nsubgraph G1\nA{A}\nB{开始测试}\nC(C)\nD[D]\nend\nsubgraph G2\nE[E]\nF(步骤名称)\nG{G}\nH[H]\nI[步骤名称]\nend\nG1 --> G2\nA -->|通过校验| B\nB --> C\nA <--> D\nD <-->|Not allowed| E\nE -->|retry| F\nB --> G\nD --> H\nB --> I\nA --> E\nD --> I\nD --> F\nG --> I\nC --> D\nF <--> A\nE -->|retry| H', { width: 480, compact: false, lang: 'en' }],
  ];
  for (const [src, opts] of cases) {
    const r = inspectRenderedEdges(src, opts);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.arrowClashes, [], src);
  }
});

test('a subgraph exit stays separate from the outgoing tracks of its members', () => {
  for (const dir of ['LR', 'RL']) {
    const src = `flowchart ${dir}\nsubgraph G1\nN0\nN1\nend\nN0 -->|long operation retry| N1\nN1 <--> N2\nN1 <--> N3\nN0 --> N4\nN4 --> N5\nN3 -->|请求重新发送| N1\nN2 -->|long operation retry| N2\nN1 -->|请求重新发送| N1\nG1 --> N5`;
    const r = inspectRenderedEdges(src, { width: 640, compact: false, lang: 'en' });
    assert.equal(r.edges.filter(e => e.from === 'G1' && e.to === 'N5').length, 1, src);
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.labelCutsOtherEdge, [], src);
    assert.deepEqual(r.arrowClashes, [], src);
  }
});

test('small frame-edge flowcharts and endpoint border checks work consistently across sizes', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const src = `flowchart ${dir}\nsubgraph U\nQ\nend\nU --> B\nB --> D\nA --> E\nB --> E\nC --> E\nC --> D`;
    assert.deepEqual(inspectDiagram(src, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] }, dir);
  }
  const boltCore = 'F@{shape: bolt, label: "Next step"}\nB --> C\nC --> D\nF -->|x| G\nF --> D';
  for (const tailLen of [0, 25, 26]) {
    const tail = tailLen ? `\nD --> ${Array.from({ length: tailLen }, (_, i) => `Z${i}`).join(' --> ')}` : '';
    const src = `flowchart TB\n${boltCore}${tail}`;
    assert.deepEqual(inspectDiagram(src, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] }, `tail=${tailLen}`);
  }
});

test('opposing labelled back-edges keep label clearance without overlapping text', () => {
  for (const dir of ['TB', 'BT']) {
    const src = `flowchart ${dir}\nA --> B\nC --> D\nD -->|长长的分支标签| B\nB -->|是| D\nD --> C`;
    const r = inspectRenderedEdges(src, { width: 800, compact: false, lang: 'en' });
    assert.deepEqual(r.geometry, [], dir);
    assert.deepEqual(r.labelCoversArrow, [], dir);
  }
});

test('bidirectional arrows keep start/start and start/end triangles separated', () => {
  const cases = [
    'flowchart RL\nB --> D\nB --> C\nB <--> C\nB --> D\nB <--> D',
    'flowchart LR\nB --> D\nB --> C\nB <--> C\nB --> D\nB <--> D',
    'flowchart LR\nA\nB{B}\nE@{shape: hex, label: "Next step"}\nH{H}\nA --> B\nB --> C\nB --> D\nB --> E\nE --> F\nE -->|x| G\nB -->|x| H\nG --> I\nB <--> A\nF --> D\nI --> B',
  ];
  for (const src of cases) {
    const r = inspectRenderedEdges(src, { width: 800, compact: false, lang: 'en' });
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.arrowClashes, [], src);
  }
});

test('fixed-glyph fork external labels stay clear of straight edges in LR and RL', () => {
  for (const dir of ['LR', 'RL']) {
    const src = `flowchart ${dir}\nF@{shape: fork, label: "Task"}\nA --> B\nB --> C\nA -->|x| F\nF --> H`;
    assert.deepEqual(inspectDiagram(src, { width: 800, lang: 'en' }), { diagnostics: [], geometry: [] }, dir);
  }
});

test('lower-gap fan-in converges to a fixed point without same-source sibling crossings', () => {
  const gap1 = 'flowchart LR\nK0 --> S\nZ23 -->|abc| T2\nT3 --> E\nS --> T1\nZ22 --> T2\nX0 --> T0\nS -->|abc| T3\nZ02 -->|abc| T0\nZ01 --> T0\nX0 --> T2\nZ10 --> T1\nZ12 --> T1\nZ21 --> T2\nS --> T0\nS --> T2';
  const gap2 = 'flowchart LR\nK0 --> S\nT3 --> E\nY02 --> T0\nX2 --> T2\nY21 --> T2\nX4 --> T0\nX2 --> T1\nY10 --> T1\nY13 --> T1\nX4 -->|abc| T3\nS -->|abc| T3\nS --> T0\nY33 --> T3\nX1 --> T1\nS --> T2\nX3 --> T2\nS --> T1\nY03 --> T0\nX1 --> T0\nX1 --> T3';
  for (const src of [gap1, gap2]) {
    const r = inspectRenderedEdges(src, { width: 800, compact: false, lang: 'en' });
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.siblingCrosses('S'), [], src);
  }
});

test('rerouted edges never leave orphaned jump arcs on untouched edges or inside subgraphs', () => {
  const cases = [
    'flowchart TB\nD{X}\nA --> B\nB --> D\nB --> A\nD --> A',
    'flowchart TB\nC{X}\nA --> B\nA --> C\nA --> D\nC --> E\nD --> A\nC --> B\nB --> E\nC --> D',
    'flowchart TB\nsubgraph Box\nD{X}\nA --> B\nB --> D\nB --> A\nD --> A\nend',
    'flowchart TB\nsubgraph Box\nC{X}\nA --> B\nA --> C\nA --> D\nC --> E\nD --> A\nC --> B\nB --> E\nC --> D\nend',
    'flowchart TB\nsubgraph Outer\nsubgraph Inner\nD{X}\nA --> B\nB --> D\nB --> A\nD --> A\nend\nend',
    'flowchart TB\nsubgraph Box\ndirection LR\nD{X}\nA --> B\nB --> D\nB --> A\nD --> A\nend',
  ];
  for (const src of cases) {
    const r = inspectRenderedEdges(src, { width: 800, compact: false, lang: 'en' });
    assert.deepEqual(r.geometry, [], src);
    assert.deepEqual(r.orphanJumps, [], src);
  }
  // Ensure legitimate crossings inside a subgraph still keep their jump arcs.
  const keepJump = 'flowchart TB\nsubgraph Box\nA --> D\nA --> E\nA --> F\nB --> D\nB --> E\nB --> F\nC --> D\nC --> E\nC --> F\nend';
  const kept = inspectRenderedEdges(keepJump, { width: 800, compact: false, lang: 'en' });
  assert.deepEqual(kept.geometry, []);
  assert.deepEqual(kept.orphanJumps, []);
  assert.ok(kept.jumpCount > 0, 'legitimate subgraph crossing should retain jump arc');
});

test('spatial segment index matches brute-force sharesRun and crosses across axis, non-axis, and floating-point boundary cases', () => {
  const sharesRunRef = (a, b, p, q, gap = 1, span = 4) => {
    const same = (x, y) => Math.abs(x - y) < .01;
    const axis = same(a.x, b.x) && same(p.x, q.x) && Math.abs(a.x - p.x) < gap - .001 ? 'y'
      : same(a.y, b.y) && same(p.y, q.y) && Math.abs(a.y - p.y) < gap - .001 ? 'x' : null;
    return Boolean(axis && Math.min(Math.max(a[axis], b[axis]), Math.max(p[axis], q[axis]))
      - Math.max(Math.min(a[axis], b[axis]), Math.min(p[axis], q[axis])) > span);
  };
  const crossesRef = (a, b) => {
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return side(a.p0, a.p1, b.p0) * side(a.p0, a.p1, b.p1) < -1e-6
      && side(b.p0, b.p1, a.p0) * side(b.p0, b.p1, a.p1) < -1e-6;
  };
  // Exact floating-point critical boundary sweep (6,012 cases across spans 4/8/12, both axes and mirrors).
  let boundaryTested = 0;
  for (const span of [4, 8, 12]) {
    for (const axis of ['x', 'y']) {
      for (const mirror of [1, -1]) {
        for (let i = 100; i <= 600; i += 1) {
          const v = i / 10;
          const pt = (k) => (axis === 'x' ? { x: mirror * k, y: 12 } : { x: 12, y: mirror * k });
          const s = { p0: pt(v - 4), p1: pt(v + span) };
          const q = { p0: pt(v), p1: pt(v + span + 5) };
          const actual = segShares(q.p0, q.p1, indexSegs([s]), 4.05, span);
          const expected = sharesRunRef(q.p0, q.p1, s.p0, s.p1, 4.05, span);
          assert.equal(actual, expected, `boundary mismatch span=${span} axis=${axis} mirror=${mirror} v=${v}`);
          boundaryTested += 1;
        }
      }
    }
  }
  assert.equal(boundaryTested, 6012);
  let seed = 135792468;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const gen = () => {
    const kind = rnd(), x = rnd() * 180, y = rnd() * 180;
    if (kind < .30) return { p0: { x, y }, p1: { x: x + (rnd() - .5) * 120, y } };
    if (kind < .60) return { p0: { x, y }, p1: { x, y: y + (rnd() - .5) * 120 } };
    if (kind < .72) return { p0: { x, y }, p1: { x: x + (rnd() - .5) * 120, y: y + (rnd() - .5) * .018 } };
    if (kind < .84) return { p0: { x, y }, p1: { x: x + (rnd() - .5) * .018, y: y + (rnd() - .5) * 120 } };
    if (kind < .94) return { p0: { x, y }, p1: { x: x + (rnd() - .5) * 90, y: y + (rnd() - .5) * 90 } };
    return { p0: { x, y }, p1: { x: x + (rnd() - .5) * .015, y: y + (rnd() - .5) * .015 } };
  };
  const pool = Array.from({ length: 150 }, gen);
  const idx = indexSegs(pool);
  assert.ok(idx.diag.length > 0 && idx.stubs.length > 0);
  let nonAxisCrossed = 0;
  for (let i = 0; i < 400; i += 1) {
    const seg = gen();
    const gap = [1.05, 4, 4.05, 12][i % 4];
    const span = [0, 4, 8][i % 3];
    assert.equal(segShares(seg.p0, seg.p1, idx, gap, span), pool.some(s => sharesRunRef(seg.p0, seg.p1, s.p0, s.p1, gap, span)));
    const wantCross = pool.reduce((n, s) => n + (crossesRef(seg, s) ? 1 : 0), 0);
    assert.equal(segCrossesCount(seg.p0, seg.p1, idx, false), wantCross);
    assert.equal(segCrossesCount(seg.p0, seg.p1, idx, true) > 0, wantCross > 0);
    if (Math.abs(seg.p0.x - seg.p1.x) >= .01 && Math.abs(seg.p0.y - seg.p1.y) >= .01 && wantCross > 0) nonAxisCrossed += 1;
  }
  assert.ok(nonAxisCrossed > 0, 'must exercise non-axis crossing queries');
});

// Exercise repair independently of the initial port selection. Rotate and mirror the
// same legal but wasteful route, both with square and rounded corners.
function fixture(direction, sign, offset, radius, labelled) {
  const horizontal = ['LR', 'RL'].includes(direction);
  const point = ([u, v]) => {
    const x = 200 + sign * u, y = ['BT', 'RL'].includes(direction) ? 400 - v : v;
    return horizontal ? { x: y, y: x } : { x, y };
  };
  const node = (id, u, v) => {
    const { x, y } = point([u, v]);
    return { id, x: x - 20, y: y - 20, w: 40, h: 40, shape: 'rect' };
  };
  const nodes = [node('a', 0, 80), node('b', offset, 320)];
  const corners = [[20, 80], [40, 80], [40, 160], [offset - 40, 160], [offset - 40, 320], [offset - 20, 320]];
  const start = point(corners[0]), segments = [];
  const add = (p1, corner) => {
    const p0 = segments.at(-1)?.p1 ?? start;
    segments.push({ p0, c1: corner ?? p0, c2: corner ?? p1, p1 });
  };
  corners.slice(1).forEach((p, i) => {
    if (!radius || i === corners.length - 2) return add(point(p));
    const toward = q => point(p.map((v, j) => v + radius * Math.sign(q[j] - v)));
    add(toward(corners[i]));
    add(toward(corners[i + 2]), point(p));
  });
  const edge = { id: 0, from: 'a', to: 'b', start, end: segments.at(-1).p1, segments };
  if (labelled) edge.labelRect = { ...point([offset - 40, 220]), w: 22, h: 22 };
  return { type: 'flowchart', direction, nodes, frames: [], width: 400, height: 400, edges: [edge] };
}

for (const dir of ['TB', 'BT', 'LR', 'RL']) for (const sign of [-1, 1]) {
  test(`${dir} side ${sign}: keep a clear channel around a blocking node`, () => {
    const g = fixture(dir, sign, 0, 4, false);
    const horizontal = ['LR', 'RL'].includes(dir);
    const v = ['BT', 'RL'].includes(dir) ? 160 : 240;
    const blocker = { id: 'c', x: (horizontal ? v : 200) - 16, y: (horizontal ? 200 : v) - 16, w: 32, h: 32, shape: 'rect' };
    g.nodes.push(blocker);
    repairRoutes(g);
    const [edge] = g.edges;
    assert.equal(axes(edge), horizontal ? 'yxy' : 'xyx');
    for (const { p0, p1 } of edge.segments) {
      assert.ok(['x', 'y'].some(k => Math.max(p0[k], p1[k]) <= blocker[k] - 8 || Math.min(p0[k], p1[k]) >= blocker[k] + 40));
    }
  });

  test(`${dir} side ${sign}: simplify long hooks without losing labels or changing a straight route`, () => {
    for (const radius of [0, 4, 6]) for (const labelled of [false, true]) for (const offset of [0, 32, 54, 60]) {
      const g = fixture(dir, sign, offset, radius, labelled);
      const [edge] = g.edges;
      assert.equal(axes(edge).length, 5);
      repairRoutes(g);
      assert.ok(axes(edge).length <= (offset ? 2 : 1), `${radius}/${labelled}/${offset}: ${axes(edge)}`);
      assert.equal(!!edge.labelRect, labelled);
      const first = structuredClone(edge);
      repairRoutes(g);
      assert.deepEqual(edge, first);
    }
  });
}
