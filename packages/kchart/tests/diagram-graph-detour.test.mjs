import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseGraph } from '../src/diagram/graph-parse.js';
import { layoutGraph } from '../src/diagram/graph-layout.js';
import { repairRoutes } from '../src/diagram/graph-route.js';
import { inspectDiagram } from './helpers/conformance.mjs';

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
