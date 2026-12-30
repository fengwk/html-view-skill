import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createContext } from '../src/core/context.js';
import { createDiagramApi } from '../src/diagram/registry.js';
import { implementations, parseEr } from '../src/diagram/er.js';
import { checkScene } from './helpers/geometry.mjs';

const api = createDiagramApi(implementations, [{ kind: 'erDiagram', syntax: 'mermaid', aliases: [], topic: 'data-model' }]);
// 意图：真实 ER 场景输出字段、局部基数标记引用，且可选圆圈与鸦爪计入描边也不相交。
test('ER scene emits attribute rows and separate cardinality glyphs', () => {
  const { svg } = api.diagram('erDiagram\nUser { int id PK }\nUser |o--o| A\nUser ||--|| B\nUser }o--o{ C\nUser }|--|{ D', { prefix: 'slice' });
  assert.match(svg, /data-kc-kind="attribute"/);
  assert.match(svg, /data-kc-kind="attribute-key"/);
  for (const marker of ['zero-one', 'exactly-one', 'zero-many', 'one-many']) {
    assert.ok(svg.includes(`marker-start="url(#slice-er-card-${marker})"`));
    assert.ok(svg.includes(`<marker id="slice-er-card-${marker}"`));
  }
  assert.match(svg, /marker-end="url\(#slice-er-card-zero-one\)"/);
  const optionalMany = /<marker id="slice-er-card-zero-many"[^>]*>(.*?)<\/marker>/.exec(svg)[1];
  const [, center, radius] = /<circle cx="(\d+)" cy="8" r="(\d+)"/.exec(optionalMany);
  const [, tip, apex] = /<path d="M(\d+) 2 L(\d+) 8/.exec(optionalMany);
  assert.ok(Number(center) + Number(radius) + 1.4 < Number(apex));
  assert.ok(Number(apex) < Number(tip) && Number(tip) < 16);
  assert.match(svg, /<text[^>]*dominant-baseline="central"[^>]*>User<\/text>/);
  assert.doesNotMatch(svg, /class="g-|document|style=/);
});

const spelling = [
  ['||', 'exactly-one'], ['ONLY ONE', 'exactly-one'], ['one', 'exactly-one'], ['1', 'exactly-one'],
  ['|o', 'zero-one'], ['o|', 'zero-one'], ['one or zero', 'zero-one'], ['zero or one', 'zero-one'],
  ['}o', 'zero-many'], ['o{', 'zero-many'], ['many(0)', 'zero-many'], ['many', 'zero-many'],
  ['zero or more', 'zero-many'], ['zero or many', 'zero-many'], ['0+', 'zero-many'],
  ['}|', 'one-many'], ['|{', 'one-many'], ['one or more', 'one-many'], ['one or many', 'one-many'],
  ['1+', 'one-many'], ['many(1)', 'one-many'], ['u', null],
];

// 意图：完整关系矩阵独立保留左右基数，四种符号连线与两种词形连线正确区分实虚线。
test('ER parses the cardinality cross product in source order', () => {
  for (const [left, startCard] of spelling) for (const [right, endCard] of spelling) {
    for (const [connector, style] of [['--', 'solid'], ['..', 'dashed'], ['.-', 'dashed'], ['-.', 'dashed'], [' To ', 'solid'], [' Optionally To ', 'dashed']]) {
      const source = `"Left side" ${left}${connector}${right} 1 : "has: items"`;
      const { model, errors } = parseEr(source);
      assert.deepEqual(errors, [], source);
      const [{ from, to, startCard: start, endCard: end, style: stroke, label }] = model.edges;
      assert.deepEqual([from, to, start, end, stroke, label], ['Left side', '1', startCard, endCard, style, 'has: items'], source);
    }
  }
  const compact = parseEr('id1||--||id2 : label');
  assert.deepEqual(compact.errors, []);
  assert.deepEqual(compact.model.edges.map(({ from, to }) => [from, to]), [['id1', 'id2']]);
  for (const source of ['A |}--{o B : invalid', 'A one tomato many B', 'A ||--|| B :']) {
    assert.equal(parseEr(source, { firstLine: 7 }).errors[0]?.line, 7, source);
  }
});

// 意图：即使从右向左布置，起止标记也必须贴在源码所示的实体；递归关系同样保留不同基数。
test('ER attaches marker references to the correct entity outlines, including self relations', () => {
  const ctx = createContext();
  const impl = implementations.erDiagram;
  const { model } = parseEr('A |o--|{ B : links\nB }o..|| B : recurses', { header: 'erDiagram RL' });
  const geometry = impl.layout(model, { width: 800, ctx }, {});
  const [edge, loop] = geometry.edges;
  const [a, b] = ['A', 'B'].map(id => geometry.nodes.find(node => node.id === id));
  assert.ok(a.x > b.x);
  assert.equal(edge.segments[0].p0.x, a.x);
  assert.equal(edge.segments.at(-1).p1.x, b.x + b.w);
  assert.deepEqual([loop.from, loop.to], ['B', 'B']);
  const { svg } = api.diagram('erDiagram RL\nA |o--|{ B : links\nB }o..|| B : recurses', { prefix: 'test' });
  assert.match(svg, /<path[^>]*marker-start="url\(#test-er-card-zero-one\)"[^>]*marker-end="url\(#test-er-card-one-many\)"/);
  assert.match(svg, /<path[^>]*marker-start="url\(#test-er-card-zero-many\)"[^>]*marker-end="url\(#test-er-card-exactly-one\)"/);
});

test('multiple ER self relations have separate cardinalities and labelled tracks in every direction', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const body = 'EMPLOYEE ||--o{ EMPLOYEE : supervises\nEMPLOYEE }o..|| EMPLOYEE : mentors\nEMPLOYEE |o--|| EMPLOYEE : replaces';
    const { model, errors } = parseEr(body, { header: `erDiagram ${dir}` });
    assert.deepEqual(errors, []);
    const { edges, nodes: [box] } = implementations.erDiagram.layout(model, { width: 800, ctx: createContext() });
    assert.equal(edges.length, 3);
    const lateral = dir === 'LR' || dir === 'RL';
    const axis = lateral ? 'x' : 'y';
    const ports = edges.flatMap(e => [e.start[axis], e.end[axis]]).sort((a, b) => a - b);
    for (let i = 1; i < ports.length; i++) assert.ok(ports[i] - ports[i - 1] >= 16, `${dir}: ${ports}`);
    for (const [i, edge] of edges.entries()) {
      assert.deepEqual([edge.startCard, edge.endCard], [model.edges[i].startCard, model.edges[i].endCard]);
      for (const p of [edge.start, edge.end]) {
        assert.ok(p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h);
        assert.ok(lateral ? p.y === box.y || p.y === box.y + box.h : p.x === box.x + box.w);
      }
      for (const stem of [edge.segments[0], edge.segments.at(-1)]) {
        const { p0, p1 } = stem;
        assert.equal(p0[axis], p1[axis]);
        assert.ok(Math.hypot(p1.x - p0.x, p1.y - p0.y) >= 16);
      }
      const r = edge.labelRect, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      assert.ok(lateral ? (dir === 'RL' ? box.y - r.y - r.h : r.y - box.y - box.h) >= 16 : r.x - box.x - box.w >= 16);
      assert.ok(edge.segments.some(({ p0, p1 }) => Math.abs(p0.x + p1.x - 2 * cx) < .01 && Math.abs(p0.y + p1.y - 2 * cy) < .01));
    }
    const { scene, svg } = api.diagram(`erDiagram\ndirection ${dir}\n${body}`, { width: 360 });
    assert.ok(svg);
    assert.deepEqual(checkScene(scene), [], dir);
  }
});

// N0→N4 must not turn through either of the intermediate cards N1 and N3.
test('long ER links keep their lane across intermediate ranks', () => {
  const source = `erDiagram
direction RL
N0 ||--o{ N1 : has
N0 ||--o{ N2 : has
N1 ||--o{ N3 : has
N3 ||--o{ N4 : has
N3 ||--o{ N5 : has
N1 ||--o{ N6 : has
N0 ||--o{ N4 : has
N5 ||--o{ N2 : "x"
N5 ||--o{ N6 : has`;
  const { scene, svg } = api.diagram(source, { width: 240, compact: true, lang: 'en' });
  assert.equal(svg.match(/marker-end=/g).length, 9);
  assert.deepEqual(checkScene(scene), []);
});

// 意图：别名不改实体身份，孤立和引号实体仍可渲染，带空格的字段、键和注释不会丢失。
test('ER renders lone and quoted entities, aliases and visible annotated rows', () => {
  const source = 'erDiagram\nLONE\np[Person]\n"Customer Account" { `array type`? *name pk, FK "Visible comment }" %% trailing\nstring(99) last\n}\np 1 to many "Customer Account" : holds';
  const { model, diagnostics } = api.parse(source);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(model.nodes.map(({ id, label }) => [id, label]), [['LONE', 'LONE'], ['p', 'Person'], ['Customer Account', 'Customer Account']]);
  assert.deepEqual(model.nodes[2].fields, [
    { type: 'array type?', name: '*name', keys: ['PK', 'FK'], comment: 'Visible comment }' },
    { type: 'string(99)', name: 'last', keys: [], comment: null },
  ]);
  const { svg, scene } = api.diagram(source, { width: 360 });
  assert.match(svg, /data-kc-kind="attribute-comment"/);
  assert.deepEqual(checkScene(scene), []);
});

// 意图：字段各列只在空白处换行，超宽标识符扩大实体与画布而不拆字。
test('ER never splits attribute words, even when the table must scroll', () => {
  const type = 'schema.LongDatabase-Type(255)[]';
  const name = 'carRegistrationNumber';
  const commentWord = 'ExternalRegistrationIdentifier'.repeat(3);
  const source = `erDiagram\nCar { ${type} ${name} PK, FK, UK "${commentWord} manual verification" }`;
  const walk = node => [node, ...(node.children ?? []).flatMap(walk)];
  for (const width of [800, 360]) {
    const { scene, diagnostics } = api.diagram(source, { width });
    assert.ok(scene, JSON.stringify(diagnostics));
    const children = walk(scene);
    const cell = kind => children.filter(n => n.meta?.kind === kind).map(n => n.text);
    assert.deepEqual(cell('attribute-type'), [type]);
    assert.deepEqual(cell('attribute'), [name]);
    assert.deepEqual(cell('attribute-key').join(' ').split(' '), ['PK', 'FK', 'UK']);
    assert.deepEqual(cell('attribute-comment'), [commentWord, 'manual verification']);
    assert.deepEqual(checkScene(scene), []);
    if (width === 360) assert.ok(scene.width > width);
  }
});

test('ER frame ports follow the visual direction, including reversed and nested links', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const body = 'subgraph G\nsubgraph H\nA ||--o{ B : x\nB }o..|| B : y\nend\nend\nG ||--o{ C : foo';
    const { model, errors } = parseEr(body, { header: `erDiagram ${dir}` });
    assert.deepEqual(errors, []);
    const graph = implementations.erDiagram.layout(model, { width: 480, ctx: createContext() });
    const g = graph.frames.find(f => f.id === 'G');
    const edge = graph.edges.find(e => e.from === 'G' && e.to === 'C');
    const axis = ['LR', 'RL'].includes(dir) ? 'x' : 'y';
    const side = { TB: g.y + g.h, BT: g.y, LR: g.x + g.w, RL: g.x }[dir];
    assert.ok(Math.abs(edge.start[axis] - side) < .01, dir);
    assert.deepEqual([edge.startCard, edge.endCard], ['exactly-one', 'zero-many']);
    const { scene } = api.diagram(`erDiagram ${dir}\n${body}`, { width: 480 });
    assert.deepEqual(checkScene(scene), [], dir);
  }
});

test('ER frame-to-member relations retain labels and cardinalities without drawing extra entities', () => {
  for (const dir of ['TB', 'BT', 'LR', 'RL']) {
    const body = 'subgraph G\nA\nend\nG ||--o{ A : owns\nA }o..|| G : inside\nG ||--o{ C : outside';
    const { model, errors } = parseEr(body, { header: `erDiagram ${dir}` });
    assert.deepEqual(errors, []);
    const graph = implementations.erDiagram.layout(model, { width: 480, ctx: createContext() });
    assert.deepEqual(graph.nodes.map(n => n.id), ['A', 'C']);
    assert.deepEqual(graph.edges.map(e => [e.from, e.to, e.startCard, e.endCard, e.label]), [
      ['G', 'A', 'exactly-one', 'zero-many', 'owns'], ['A', 'G', 'zero-many', 'exactly-one', 'inside'],
      ['G', 'C', 'exactly-one', 'zero-many', 'outside'],
    ]);
    assert.equal(graph.labels.length, 3);
    const g = graph.frames[0], c = graph.nodes[1];
    // The internal port must not consume the outside entity's rank.
    assert.ok({ TB: g.y + g.h < c.y, BT: c.y + c.h < g.y, LR: g.x + g.w < c.x, RL: c.x + c.w < g.x }[dir]);
    for (const e of graph.edges) {
      const p = e.fromFrame ? e.start : e.end;
      assert.ok([p.x - g.x, p.y - g.y, p.x - g.x - g.w, p.y - g.y - g.h].some(d => Math.abs(d) < .01));
      assert.ok(e.labelRect);
    }
    const { scene, svg } = api.diagram(`erDiagram ${dir}\n${body}`, { width: 480 });
    assert.equal(svg.match(/marker-end=/g)?.length, 3);
    assert.deepEqual(checkScene(scene), [], dir);
  }
});

// 意图：前向子图引用不会造出假实体，且连到框边界时仍保留封闭子图的局部方向。
test('ER links to nested frames without disabling closed-frame direction', () => {
  const source = 'erDiagram\nA ||--|| Outer : links\nsubgraph Outer [Outer frame]\n  direction LR\n  subgraph Inner\n    B\n  end\nend';
  const { model } = api.parse(source);
  assert.deepEqual(model.nodes.map(({ id, parent }) => [id, parent]), [['A', null], ['B', 'Inner']]);
  assert.deepEqual(model.subgraphs.map(({ id, parent }) => [id, parent]), [['Outer', null], ['Inner', 'Outer']]);
  assert.equal(model.edges[0].toFrame, true);
  const { svg, scene, diagnostics } = api.diagram(source, { width: 360 });
  assert.deepEqual(diagnostics, []);
  assert.match(svg, /data-kc-kind="frame"/);
  assert.deepEqual(checkScene(scene), []);
});

// 意图：共享前言、可访问性、样式、链接与标签正常接线；未知资源不阻止渲染或重复告警。
test('ER applies shared presentation and normalizes labels and icons', () => {
  const source = `---
config:
  look: handDrawn
---
erDiagram
accTitle: Accessible ER
accDescr: Entity relationships
A["fa:fa-user Owner #9829;"]
A:::warn ||--o{ B:::good : "tabler:mail owns<br>many"
B { int id PK "fa:fa-does-not-exist note" }
C["fa:fa-does-not-exist other"]
classDef good fill:#00aa66
style A fill:#f00,stroke-width:4px
linkStyle 0 stroke:#f00
click A href "https://example.com" "View owner" _blank
click B href "javascript:alert(1)"`;
  const { model } = api.parse(source, { lang: 'en' });
  assert.deepEqual(model.nodes.map(({ status }) => status), ['danger', 'ok', null]);
  const { svg, scene, diagnostics } = api.diagram(source, { width: 360, lang: 'en' });
  assert.deepEqual(diagnostics.map(d => d.code).sort(), ['IGNORED_ASSET', 'IGNORED_CONFIG', 'IGNORED_INTERACTION', 'IGNORED_STYLE']);
  assert.deepEqual(checkScene(scene), []);
  assert.match(svg, /<title[^>]*>Accessible ER<\/title>/);
  assert.match(svg, /<desc[^>]*>Entity relationships<\/desc>/);
  assert.match(svg, /href="https:\/\/example\.com"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(svg, /Owner ♥/);
  assert.equal([...svg.matchAll(/data-kc-kind="icon"/g)].length, 2);
  assert.match(svg, /marker-start="url\(#[^"]*er-card-exactly-one-danger\)"/);
  assert.doesNotMatch(svg, /fa-does-not-exist|javascript:/);
});
