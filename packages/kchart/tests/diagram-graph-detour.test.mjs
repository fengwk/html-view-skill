import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseGraph } from '../src/diagram/graph-parse.js';
import { layoutGraph } from '../src/diagram/graph-layout.js';
import { repairRoutes } from '../src/diagram/graph-route.js';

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
      assert.equal(axes(edge), 'yxy');
      assert.ok(Math.abs(edge.end.x - node.x - node.w / 2) < .01);
    }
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
