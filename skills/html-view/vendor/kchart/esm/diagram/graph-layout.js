import { __exportAll } from "../_virtual/_rolldown/runtime.js";
import { DIRECTIONS, FONT as FONT$1, fallbackMeasure, maxWidthOf, warning, wrapText } from "./support.js";
import { crosses, edgeMarkerTris, placeGraphLabels, repairRoutes, routeConflicts, triOverlap } from "./graph-route.js";
import { flowOutlineName, outlinePort, shapeGlyphBox, shapeOutline, shapeSize } from "./shapes.js";
// src/diagram/graph-layout.js
var graph_layout_exports = /* @__PURE__ */ __exportAll({ layoutGraph: () => layoutGraph });
var FONT = {
	...FONT$1,
	frame: {
		size: 13,
		weight: 600
	},
	erHead: {
		size: 14,
		weight: 600
	},
	erAttr: {
		size: 13,
		weight: 400
	},
	erKey: {
		size: 12,
		weight: 400
	}
};
var FRAME_PAD = 14;
var MARGIN = 16;
var SIDE_PORT_FRACTION = .4;
var LOOP_EXT = 24;
var ER_STUB = 18;
var ER_PORT_SPACING = 28;
var markOf = (cls) => cls === "new" ? "+ " : cls === "info" ? "~ " : cls === "ok" ? "= " : "";
function labelBlock(item, rect) {
	const titleH = item.titleLines.length * 19;
	const descH = item.descLines.length * 17;
	const gap = item.descLines.length ? 7 : 0;
	const top = rect.y + Math.max(10, (rect.h - titleH - gap - descH) / 2);
	return {
		titleY: top + titleH / 2,
		descY: item.descLines.length ? top + titleH + gap + descH / 2 : null
	};
}
var hgap = (a, b) => {
	if (a.kind === "real" && b.kind === "real") return 28;
	if (a.kind === "label" || b.kind === "label") return 18;
	return 20;
};
function collapseFrames(model) {
	const frames = new Map(model.subgraphs.map((frame) => [frame.id, frame]));
	if (![...frames.values()].some((frame) => frame.view === "collapsed")) return model;
	const byId = new Map([...model.nodes, ...model.subgraphs].map((item) => [item.id, item]));
	const redirects = /* @__PURE__ */ new Map();
	for (const item of byId.values()) {
		let collapsed = item.view === "collapsed" ? item.id : null;
		for (let parent = item.parent; parent; parent = frames.get(parent)?.parent) if (frames.get(parent)?.view === "collapsed") collapsed = parent;
		if (collapsed != null) redirects.set(item.id, collapsed);
	}
	const nodes = model.nodes.filter((node) => !redirects.has(node.id));
	for (const frame of frames.values()) if (redirects.get(frame.id) === frame.id) nodes.push({
		...frame,
		label: frame.title,
		shape: "rounded",
		kind: "collapsed"
	});
	const subgraphs = model.subgraphs.filter((frame) => !redirects.has(frame.id));
	const edges = model.edges.flatMap((edge) => {
		const from = redirects.get(edge.from) ?? edge.from, to = redirects.get(edge.to) ?? edge.to;
		if (from === to && redirects.has(from)) return [];
		return [{
			...edge,
			from,
			to,
			fromFrame: edge.fromFrame && !redirects.has(from),
			toFrame: edge.toFrame && !redirects.has(to)
		}];
	});
	return {
		...model,
		nodes,
		subgraphs,
		edges
	};
}
function crossingCount(geometry) {
	const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
	const runs = geometry.edges.filter((edge) => edge.style !== "invisible").map((edge) => edge.segments);
	let count = 0;
	for (let i = 0; i < runs.length; i += 1) for (let j = i + 1; j < runs.length; j += 1) for (const a of runs[i]) for (const b of runs[j]) if (side(a.p0, a.p1, b.p0) * side(a.p0, a.p1, b.p1) < -1e-6 && side(b.p0, b.p1, a.p0) * side(b.p0, b.p1, a.p1) < -1e-6) count += 1;
	return count;
}
function outsideKeys(geometry, members, ids) {
	const lr = geometry.direction === "LR" || geometry.direction === "RL";
	const centers = new Map([...geometry.nodes, ...geometry.frames].map((item) => [item.id, lr ? item.y + item.h / 2 : item.x + item.w / 2]));
	return new Map(ids.map((id) => {
		const outside = geometry.model.edges.flatMap((edge) => edge.from === id && !members.has(edge.to) ? [edge.to] : edge.to === id && !members.has(edge.from) ? [edge.from] : []).map((other) => centers.get(other)).filter(Number.isFinite);
		return [id, outside.length ? outside.reduce((sum, value) => sum + value, 0) / outside.length : centers.get(id)];
	}));
}
var ORDER_SEARCH_NODES = 60;
var ORDER_SEARCH_TRIES = 12;
function orderBlocks(geometry, settle) {
	if (!geometry.blocks?.length || geometry.nodes.length > ORDER_SEARCH_NODES) return {
		geometry,
		hints: null
	};
	const seqOf = new Map(geometry.model.nodes.map((node) => [node.id, node.seq]));
	let best = geometry, score = crossingCount(geometry), hints = /* @__PURE__ */ new Map(), tries = 0;
	for (const block of geometry.blocks) {
		if (!score) break;
		const ids = block.members.filter((id) => seqOf.has(id));
		if (ids.length < 2) continue;
		const keys = outsideKeys(best, new Set(block.members), ids);
		const seqs = ids.map((id) => seqOf.get(id)).sort((a, b) => a - b);
		const tried = /* @__PURE__ */ new Set([ids.slice().sort((a, b) => (hints.get(a) ?? seqOf.get(a)) - (hints.get(b) ?? seqOf.get(b))).join("\n")]);
		for (const tie of [1, -1]) {
			const order = ids.slice().sort((a, b) => keys.get(a) - keys.get(b) || tie * (seqOf.get(a) - seqOf.get(b)));
			if (tried.has(order.join("\n")) || tries >= ORDER_SEARCH_TRIES) continue;
			tried.add(order.join("\n"));
			tries += 1;
			const next = new Map(hints);
			order.forEach((id, index) => next.set(id, seqs[index]));
			const candidate = settle(next);
			if (!candidate.blocks) continue;
			const count = crossingCount(candidate);
			if (count < score) ({best, score, hints} = {
				best: candidate,
				score: count,
				hints: next
			});
		}
	}
	return {
		geometry: best,
		hints
	};
}
function bendCount({ segments }) {
	if (!segments?.length) return 0;
	let bends = 0, previous = null;
	for (const { p0, p1, kind } of segments) {
		if (kind === "corner" || kind === "jump") continue;
		const dx = Math.abs(p1.x - p0.x), dy = Math.abs(p1.y - p0.y);
		if (dx + dy < .01) continue;
		const axis = dx < .01 ? "y" : dy < .01 ? "x" : null;
		if (!axis) continue;
		if (previous && previous !== axis) bends += 1;
		previous = axis;
	}
	return bends;
}
function totalRetreat(geometry) {
	const d = geometry.direction;
	const coord = (p) => d === "LR" ? p.x : d === "RL" ? -p.x : d === "BT" ? -p.y : p.y;
	let sum = 0;
	for (const e of geometry.edges) {
		if (e.style === "invisible" || e.self || e.reversed || !e.segments?.length) continue;
		if (e.start && e.end && coord(e.start) > coord(e.end) + 1) continue;
		for (const s of e.segments) {
			if (s.kind === "corner" || s.kind === "jump") continue;
			sum += Math.max(0, coord(s.p0) - coord(s.p1));
		}
	}
	return sum;
}
var BALANCE_MAX_NODES = ORDER_SEARCH_NODES;
function balanceDecisions(source, options, base) {
	if (source.type !== "flowchart" || source.variant === "agentflow" || source.subgraphs.length || source.nodes.length > BALANCE_MAX_NODES || source.nodes.some((n) => n.block)) return base;
	const isDecision = (n) => n.kind === "choice" || ["diam", "choice"].includes(flowOutlineName(n.shape));
	const forks = new Set(base.edges.filter((e) => !e.self && e.style !== "invisible" && bendCount(e) >= 2).map((e) => e.from));
	if (!base.nodes.some((n) => forks.has(n.id) && isDecision(n) && base.edges.filter((e) => e.from === n.id && !e.reversed && !e.self && e.style !== "invisible").length === 2)) return base;
	const moved = /* @__PURE__ */ new Set(), forkTargets = /* @__PURE__ */ new Set();
	const state = {
		moved,
		forkTargets,
		changed: false,
		margin: Math.min(12, Math.max(0, (options.width ?? Infinity) - base.width))
	};
	const candidate = layoutCore({
		...source,
		edges: source.edges.map((e) => ({ ...e }))
	}, options, state);
	if (!state.changed || candidate.width > base.width + state.margin + .01 || candidate.height > base.height + 12 + .01) return base;
	repairRoutes(candidate, /* @__PURE__ */ new Map(), {
		moved,
		forkTargets,
		retry: options.retry
	});
	const gains = candidate.edges.map((e, i) => bendCount(base.edges[i]) - bendCount(e));
	const crossings = (g) => crossingCount(g) + g.edges.reduce((n, e) => n + e.segments.filter((s) => s.kind === "jump").length / 2, 0);
	return gains.every((g) => g >= 0) && gains.some((g) => g > 0) && crossings(candidate) <= crossings(base) && totalRetreat(candidate) <= totalRetreat(base) + .01 ? candidate : base;
}
function sameGraph(a, b) {
	const same = (left, right, fields) => left.length === right.length && left.every((item, i) => fields.every((key) => item[key] === right[i][key]));
	return same(a.nodes, b.nodes, ["id", "parent"]) && same(a.frames, b.frames, ["id", "parent"]) && same(a.labels, b.labels, ["edge"]) && same(a.edges, b.edges, [
		"id",
		"from",
		"to",
		"self",
		"label",
		"startMark",
		"endMark"
	]) && b.edges.every((edge, i) => edge.segments.length && !!edge.labelRect === !!a.edges[i].labelRect);
}
function chooseRoutes(source, draw) {
	const base = draw();
	if (!["flowchart", "state"].includes(source.type) || source.variant === "agentflow" || base.nodes.length > ORDER_SEARCH_NODES || base.edges.length > 100) return base;
	const issues = routeConflicts(base);
	const { tracks, labels, arrows, fans, loops, through, foreign } = issues;
	if (!tracks && !labels && !arrows && !loops && !through && !foreign) return base;
	const attempts = [];
	if (foreign || loops) attempts.push({});
	if (labels) {
		const widenReturns = base.edges.some((e) => e.reversed && e.labelRect);
		if (widenReturns && !source.nodes.some((n) => n.block)) attempts.push({
			labels: true,
			widenReturns
		});
		attempts.push({ labels: true });
	}
	if (fans.size && source.type === "flowchart") {
		const counts = /* @__PURE__ */ new Map();
		for (const e of base.edges) if (fans.has(e.from) && !e.self && e.style !== "invisible") counts.set(e.from, (counts.get(e.from) || 0) + 1);
		const side = base.direction === "LR" || base.direction === "RL" ? "h" : "w";
		const exits = base.nodes.filter((n) => counts.has(n.id) && ["rect", "rounded"].includes(flowOutlineName(n.shape)));
		for (const pitch of [5, 12]) if (exits.some((n) => n[side] < 8 + (counts.get(n.id) - 1) * pitch)) attempts.push({
			labels,
			counts,
			pitch
		});
	}
	if (loops) attempts.push({ splitFace: true });
	const gutter = {
		gutter: 12,
		tracks: true,
		labels: true,
		reverse: true
	};
	const tight = base.blocks?.length && tracks && !fans.size;
	if (tight) attempts.push(gutter);
	if (tracks || arrows || through) attempts.push({
		tracks: true,
		labels
	});
	if (tracks || arrows || through || labels || loops) attempts.push({
		reverse: true,
		labels,
		narrow: loops
	}, {
		longest: true,
		tracks: true,
		labels
	});
	if (!tight) attempts.push(gutter);
	const defects = [
		"foreign",
		"through",
		"arrows",
		"labels",
		"loops",
		"tracks"
	];
	const bends = (g) => g.edges.reduce((sum, edge) => sum + bendCount(edge), 0);
	const cost = (g, score) => score.crossings * 8 + bends(g) + totalRetreat(g) / 12 + g.width * g.height / (base.width * base.height);
	let best = base, score = issues;
	for (const retry of attempts.slice(0, 6)) {
		if (!retry.pitch && !defects.some((key) => score[key]) && score.crossings <= issues.crossings + 2 && bends(best) < bends(base) + 6) break;
		const candidate = draw({
			...retry,
			foreign,
			loops
		});
		if (!sameGraph(base, candidate)) continue;
		const next = routeConflicts(candidate);
		if (defects.some((key) => next[key] > issues[key])) continue;
		const diff = defects.find((key) => next[key] !== score[key]);
		if (diff ? next[diff] < score[diff] : best !== base && cost(candidate, next) < cost(best, score)) {
			best = candidate;
			score = next;
		}
	}
	return best;
}
function layoutGraph(source, options = {}, info = {}) {
	let order = null;
	const geometry = chooseRoutes(source, (retry) => {
		const model = {
			...source,
			edges: source.edges.map((e) => ({ ...e }))
		};
		const opts = {
			...options,
			retry
		};
		if (model.type === "er") return arrangeGraph(model, opts, info);
		const settle = (hints) => repairRoutes(arrangeGraph(model, opts, info, true, hints), /* @__PURE__ */ new Map(), { retry });
		const arranged = retry ? {
			geometry: settle(order),
			hints: order
		} : orderBlocks(settle(null), settle);
		order = arranged.hints;
		const graph = balanceDecisions(model, opts, arranged.geometry);
		placeGraphLabels(graph, options.measure ?? fallbackMeasure);
		return graph;
	});
	delete geometry.blocks;
	if (source.type !== "er" && (source.nodes.length > 60 || geometry.width > (options.width ?? Infinity) * 2)) geometry.errors = [warning("LARGE_DIAGRAM", options.lang ?? info.lang, info.headerLine ?? 1, "图较大，可在框内滚动", "Large diagram; scroll within the frame", "考虑拆成多张图", "Consider splitting the diagram")];
	return geometry;
}
function arrangeGraph(source, options, info, allowCompact = true, hints = null) {
	const model = collapseFrames(source);
	const frames = new Map(model.subgraphs.map((frame) => [frame.id, frame]));
	const childRegions = new Set(model.subgraphs.filter((frame) => frame.kind === "divider").map((frame) => frame.parent));
	const hidden = /* @__PURE__ */ new Set(), localEdges = /* @__PURE__ */ new Set(), blocks = /* @__PURE__ */ new Map();
	const nodes = [...model.nodes], edges = [...model.edges];
	const measure = options.measure ?? fallbackMeasure;
	const isMember = (item, frame) => {
		for (let parent = item.parent; parent; parent = frames.get(parent)?.parent) if (parent === frame.id) return true;
		return false;
	};
	const all = [...nodes, ...model.subgraphs];
	const occupied = new Set(all.map((item) => item.parent));
	const mixedStages = model.variant !== "agentflow" && model.subgraphs.filter((frame) => !frame.parent).length >= 2 && !edges.some((edge) => edge.fromFrame || edge.toFrame);
	const compact = allowCompact && model.type === "flowchart" && nodes.length > 0 && (mixedStages || nodes.every((item) => item.parent != null));
	const flowConfig = Object.entries(info.config ?? {}).find(([key]) => key.toLowerCase() === "flowchart")?.[1];
	const inheritDir = Object.entries(flowConfig ?? {}).some(([key, value]) => key.toLowerCase() === "inheritdir" && value === true);
	const projected = /* @__PURE__ */ new Map();
	const frameLoops = new Set(edges.filter((e) => e.from === e.to && frames.has(e.from)).map((e) => e.from));
	for (const frame of [...frames.values()].sort((a, b) => a.depth - b.depth || a.seq - b.seq)) {
		const wholeBlock = compact && !frame.parent;
		const inline = occupied.has(frame.id) && !(wholeBlock || frame.dir || inheritDir || frame.kind === "composite" || frame.kind === "divider" || childRegions.has(frame.id));
		if (hidden.has(frame.id) || inline && !frameLoops.has(frame.id)) continue;
		const members = new Set(occupied.has(frame.id) ? all.filter((item) => isMember(item, frame)).map((item) => item.id) : []);
		const external = edges.some((edge) => members.has(edge.from) !== members.has(edge.to));
		if (external && !wholeBlock) continue;
		for (const id of members) projected.set(id, frame.id);
		const topLevel = (item) => item.parent === frame.id ? {
			...item,
			parent: null
		} : item;
		const hinted = (item) => hints?.has(item.id) ? {
			...item,
			orderSeq: hints.get(item.id)
		} : item;
		const inside = edges.filter((edge) => members.has(edge.from) && members.has(edge.to));
		const innerDirection = !external && frame.dir ? frame.dir : model.type === "flowchart" && (inheritDir || external || inline) ? model.direction : "TB";
		const inner = arrangeGraph({
			...model,
			direction: innerDirection,
			nodes: nodes.filter((item) => members.has(item.id)).map(topLevel).map(hinted),
			subgraphs: model.subgraphs.filter((item) => members.has(item.id)).map(topLevel),
			edges: inside
		}, options, info, false);
		const lines = frame.title ? wrapText(frame.title, 200, FONT.frame, measure) : frame.icon ? [""] : [];
		const descLines = (frame.desc ?? []).flatMap((line) => wrapText(line, 180, FONT.body, measure));
		const titleW = Math.max(maxWidthOf(lines, FONT.frame, measure) + (frame.icon ? 22 : 0), maxWidthOf(descLines, FONT.body, measure));
		const titleH = lines.length * 17 + (descLines.length ? 4 + descLines.length * 16 : 0);
		const titleBand = titleH ? titleH + 8 : 0;
		const w = Math.max(inner.width, titleW + 32), h = inner.height + titleBand;
		blocks.set(frame.id, {
			frame,
			inner,
			lines,
			descLines,
			titleW,
			titleH,
			titleBand,
			w,
			h,
			members,
			whole: wholeBlock
		});
		for (const id of members) hidden.add(id);
		for (const edge of inside) localEdges.add(edge);
	}
	if (!blocks.size) return layoutCore(model, options);
	const proxy = (id) => blocks.has(id);
	const redirects = /* @__PURE__ */ new Map();
	const outerEdges = edges.filter((edge) => !localEdges.has(edge)).map((edge) => {
		const from = projected.get(edge.from) ?? edge.from, to = projected.get(edge.to) ?? edge.to;
		if (from !== edge.from || to !== edge.to) redirects.set(edge.seq, edge);
		return {
			...edge,
			from,
			to,
			fromFrame: edge.fromFrame && !proxy(from),
			toFrame: edge.toFrame && !proxy(to)
		};
	});
	const visible = nodes.filter((item) => !hidden.has(item.id));
	const proxies = [...blocks.values()].map(({ frame, w, h }) => ({
		...frame,
		label: "",
		block: {
			w,
			h
		},
		shape: "rect"
	}));
	const strip = !visible.length && !outerEdges.length && proxies.every((p) => p.kind === "divider" && !p.parent);
	const horizontal = model.direction === "TB" || model.direction === "BT";
	let at = MARGIN;
	const compartments = strip ? proxies.sort((a, b) => a.seq - b.seq).map(({ id, block: { w, h } }) => {
		const item = {
			id,
			x: horizontal ? at : MARGIN,
			y: horizontal ? MARGIN : at,
			w,
			h
		};
		at += (horizontal ? w : h) + MARGIN;
		return item;
	}) : [];
	const outer = strip ? {
		type: model.type,
		direction: model.direction,
		edges: [],
		frames: [],
		labels: [],
		ranks: [],
		nodes: compartments,
		width: horizontal ? at : Math.max(...compartments.map((p) => p.w)) + 32,
		height: horizontal ? Math.max(...compartments.map((p) => p.h)) + 32 : at
	} : layoutCore({
		...model,
		nodes: [...visible, ...proxies],
		subgraphs: model.subgraphs.filter((frame) => !hidden.has(frame.id) && !proxy(frame.id)),
		edges: outerEdges
	}, options);
	if (compact && mixedStages && outerEdges.length && outerEdges.every((edge) => redirects.has(edge.seq))) {
		const axis = horizontal ? "y" : "x", span = horizontal ? "h" : "w";
		const cross = horizontal ? "x" : "y", size = horizontal ? "w" : "h";
		const ordered = [...outer.nodes].sort((a, b) => a[axis] - b[axis]);
		const links = new Map(ordered.map((node) => [node.id, /* @__PURE__ */ new Set()]));
		for (const edge of outerEdges) links.get(edge.from)?.add(edge.to);
		const reverse = model.direction === "BT" || model.direction === "RL";
		if (ordered.length > 1 && ordered.slice(1).every((node, i) => {
			const before = ordered[i];
			return node[axis] >= before[axis] + before[span] && (reverse ? links.get(node.id).has(before.id) : links.get(before.id).has(node.id));
		})) {
			const middle = (horizontal ? outer.width : outer.height) / 2;
			for (const [i, node] of ordered.entries()) {
				let center = middle;
				if (!blocks.has(node.id) && (i === 0 || i === ordered.length - 1)) {
					const incident = outerEdges.filter((edge) => edge.from === node.id || edge.to === node.id);
					const block = blocks.get(ordered[i === 0 ? 1 : i - 1].id);
					if (block && incident.length === 1) {
						const original = redirects.get(incident[0].seq);
						const member = block.inner.nodes.find((item) => item.id === (original.from === node.id ? original.to : original.from));
						if (member) {
							const aligned = middle - (horizontal ? block.inner.width / 2 : block.h / 2 - block.titleBand) + member[cross] + member[size] / 2;
							const limit = MARGIN + node[size] / 2;
							if (aligned >= limit && aligned <= 2 * middle - limit) center = aligned;
						}
					}
				}
				const at = center - node[size] / 2, delta = at - node[cross];
				node[cross] = at;
				if (!horizontal && !blocks.has(node.id)) {
					node.titleY += delta;
					if (node.descY != null) node.descY += delta;
				}
			}
		}
	}
	const retained = [];
	for (const node of outer.nodes) {
		const block = blocks.get(node.id);
		if (!block) {
			retained.push(node);
			continue;
		}
		const { frame, inner, lines, descLines, titleW, titleH, titleBand, w, h } = block;
		const dx = node.x + (w - inner.width) / 2, dy = node.y + titleBand;
		const move = (p) => p && {
			...p,
			x: p.x + dx,
			y: p.y + dy
		};
		const attach = (item) => item.parent == null ? frame.id : item.parent;
		outer.frames.push({
			...frame,
			x: node.x,
			y: node.y,
			w,
			h,
			lines,
			descLines,
			titleRect: {
				x: node.x + 16,
				y: node.y + 10,
				w: titleW,
				h: titleH
			}
		});
		outer.frames.push(...inner.frames.map((item) => ({
			...move(item),
			parent: attach(item),
			titleRect: move(item.titleRect)
		})));
		retained.push(...inner.nodes.map((item) => ({
			...move(item),
			parent: attach(item),
			titleY: item.titleY + dy,
			descY: item.descY == null ? null : item.descY + dy
		})));
		outer.labels.push(...inner.labels.map(move));
		outer.edges.push(...inner.edges.map((edge) => ({
			...edge,
			start: move(edge.start),
			end: move(edge.end),
			labelRect: move(edge.labelRect),
			segments: edge.segments.map((seg) => ({
				...seg,
				p0: move(seg.p0),
				c1: move(seg.c1),
				c2: move(seg.c2),
				p1: move(seg.p1)
			}))
		})));
	}
	for (const edge of outer.edges) {
		if (proxy(edge.from)) edge.fromFrame = true;
		if (proxy(edge.to)) edge.toFrame = true;
	}
	const result = {
		...outer,
		nodes: retained,
		model
	};
	if (redirects.size) {
		repairRoutes(result, redirects, { retry: options.retry });
		if ([...redirects].some(([seq, original]) => !result.edges.some((edge) => edge.id === seq && edge.from === original.from && edge.to === original.to))) return arrangeGraph(source, options, info, false);
	}
	if (compact) result.blocks = [...blocks.values()].filter((block) => block.whole).map(({ frame, members }) => ({
		id: frame.id,
		members: [...members]
	}));
	return result;
}
function planLoops(edges, isLR, measure, er) {
	const loops = edges.map((edge) => {
		const labelLines = edge.label ? wrapText(edge.label, 120, FONT.label, measure) : edge.icon ? [""] : [];
		const w = labelLines.length ? maxWidthOf(labelLines, FONT.label, measure) + 10 + (edge.icon && !er ? 22 : 0) : 0;
		const h = labelLines.length ? labelLines.length * 16 + 6 : 0;
		return {
			edge,
			labelLines,
			labelW: isLR ? h : w,
			labelH: isLR ? w : h
		};
	});
	let right = 0, halfSpan = 0;
	for (const loop of [...loops].sort((a, b) => a.labelH - b.labelH)) {
		const halfW = loop.labelW / 2;
		loop.extent = Math.max(LOOP_EXT, halfW + (er ? 22 : 12), right + Math.max(12, halfW + 8));
		right = loop.extent + halfW;
		const pitch = er ? ER_STUB : 12;
		halfSpan = er && loops.length === 1 ? pitch / 2 : Math.max(er ? pitch / 2 : 8, loop.labelH / 2 + 3, halfSpan ? halfSpan + pitch : 0);
		loop.halfSpan = halfSpan;
	}
	return {
		loops,
		right,
		halfSpan
	};
}
function layoutCore(model, { measure = fallbackMeasure, lang, ctx, renderOptions, retry } = {}, movedForks = null) {
	const direction = DIRECTIONS.includes(model.direction) ? model.direction : "TB";
	const isLR = direction === "LR" || direction === "RL";
	const clusters = /* @__PURE__ */ new Map();
	const root = {
		id: null,
		model: null,
		parent: null,
		children: [],
		seq: -1,
		depth: 0,
		title: "",
		titleLines: [],
		descLines: [],
		titleW: 0,
		titleBand: 0
	};
	const realItems = [];
	const realById = /* @__PURE__ */ new Map();
	const selfEdges = /* @__PURE__ */ new Map();
	const warnings = [];
	for (const edge of model.edges) if (edge.from === edge.to && !edge.fromFrame && !edge.toFrame) {
		if (!selfEdges.has(edge.from)) selfEdges.set(edge.from, []);
		selfEdges.get(edge.from).push(edge);
	}
	const measureNode = (node) => {
		const flowShape = model.type === "flowchart" && flowOutlineName(node.shape);
		const glyph = flowShape && shapeGlyphBox(flowShape, 1, 1, direction);
		const titleText = !glyph || node.explicitLabel || node.label !== node.id ? (model.mermaid ? "" : markOf(node.class)) + (node.label ?? node.id) : "";
		const titleLines = !titleText ? [] : wrapText(titleText, node.kind === "er" ? 180 : 200, FONT.title, measure);
		const descLines = [];
		for (const desc of node.desc || []) descLines.push(...wrapText(desc, 200, FONT.body, measure));
		let tw;
		let th;
		let er = null;
		if (node.kind === "start") {
			tw = 14;
			th = 14;
		} else if (node.kind === "end") {
			tw = 18;
			th = 18;
		} else if (node.kind === "choice") {
			tw = 34;
			th = 34;
		} else if (node.kind === "fork" || node.kind === "join") {
			tw = isLR ? 10 : 70;
			th = isLR ? 70 : 10;
		} else if (node.kind === "er") {
			const pad = 12;
			const headLines = titleLines;
			const headW = maxWidthOf(headLines, FONT.erHead, measure);
			const typeW = Math.max(36, ...node.fields.map((f) => maxWidthOf(wrapText(f.type, 80, FONT.erAttr, measure), FONT.erAttr, measure)));
			const keyW = Math.max(24, ...node.fields.map((f) => maxWidthOf([f.keys.join(" ")], FONT.erKey, measure)));
			const nameMax = Math.max(60, 216 - typeW - 24 - keyW);
			const rows = node.fields.map((f) => {
				const typeLines = wrapText(f.type, 80, FONT.erAttr, measure);
				const nameLines = wrapText(f.name, nameMax, FONT.erAttr, measure);
				const keyText = f.keys.join(" ");
				const rowH = Math.max(typeLines.length, nameLines.length) * 17 + 8;
				return {
					...f,
					typeLines,
					nameLines,
					keyText,
					rowH
				};
			});
			const nameW = Math.max(60, ...rows.map((r) => maxWidthOf(r.nameLines, FONT.erAttr, measure)));
			tw = Math.max(132, 24 + Math.max(headW, typeW + 12 + nameW + 12 + keyW));
			const headerH = headLines.length * 19 + 14;
			th = headerH + rows.reduce((sum, row) => sum + row.rowH, 0) + 6;
			er = {
				headLines,
				typeW,
				nameW,
				keyW,
				headerH,
				rows,
				pad
			};
		} else {
			const titleW = maxWidthOf(titleLines, FONT.title, measure);
			const descW = maxWidthOf(descLines, FONT.body, measure);
			tw = Math.max(64, Math.max(titleW, descW) + 28);
			th = 20 + titleLines.length * 19 + (descLines.length ? 5 + descLines.length * 17 : 0);
			th = Math.max(40, th) + (node.kind === "collapsed" ? 20 : 0) + (node.icon ? (node.iconHeight ?? 16) + 8 : 0);
			if (node.icon && node.iconHeight) tw = Math.max(tw, node.iconHeight + 28);
			if (flowShape) {
				[tw, th] = shapeSize(flowShape, tw, th, direction, titleLines.length > 0);
				if (glyph && titleLines.length) th = Math.max(th, titleLines.length * 19 + 12);
			} else if (node.shape === "diamond") {
				tw *= 1.7;
				th *= 1.7;
			} else if (node.shape === "circle") {
				const d = Math.max(48, Math.max(tw, th) * 1.3);
				tw = d;
				th = d;
			} else if (node.shape === "hexagon") tw += 34;
			else if (node.shape === "cylinder") th += 12;
		}
		if (node.block) ({w: tw, h: th} = node.block);
		const exits = retry?.counts?.get(node.id);
		if (exits > 1 && !node.block && !glyph && model.type === "flowchart" && ["rect", "rounded"].includes(flowShape)) {
			const required = 8 + (exits - 1) * retry.pitch;
			if (isLR) th = Math.max(th, required);
			else tw = Math.max(tw, required);
		}
		const loops = selfEdges.get(node.id) || [];
		let loopExtra = 0;
		let loopPlans = [];
		if (loops.length) {
			const plan = planLoops(loops, isLR, measure, model.type === "er");
			loopPlans = plan.loops;
			loopExtra = plan.right;
			if (model.type === "er") {
				const required = 2 * (plan.halfSpan + 8);
				if (isLR) tw = Math.max(tw, required);
				else th = Math.max(th, required);
			} else if (loops.length > 1 && !glyph && (!node.block || node.block.elastic) && ![
				"start",
				"end",
				"choice",
				"fork",
				"join"
			].includes(node.kind)) {
				const required = plan.halfSpan / SIDE_PORT_FRACTION;
				if (isLR) tw = Math.max(tw, required);
				else th = Math.max(th, required);
				if (flowShape === "circle" || flowShape === "dbl-circ" || node.shape === "circle") tw = th = Math.max(tw, th);
			}
		}
		const cross = isLR ? th : tw;
		const flow = isLR ? tw : th;
		return {
			kind: "real",
			node,
			id: node.id,
			seq: node.orderSeq ?? node.seq,
			tw,
			th,
			bw: cross + loopExtra,
			bh: Math.max(flow, ...loopPlans.map((loop) => loop.labelH)),
			offsetCross: loopExtra ? (model.type === "er" && direction === "RL" ? 1 : -1) * loopExtra / 2 : 0,
			titleLines,
			descLines,
			er,
			loopPlans,
			selfLoops: loops,
			parent: node.parent || null,
			cluster: null,
			up: [],
			down: [],
			rank: 0
		};
	};
	for (const node of model.nodes) {
		const item = measureNode(node);
		realItems.push(item);
		realById.set(node.id, item);
	}
	const nodeById = new Map(model.nodes.map((node) => [node.id, node]));
	if (!realItems.length) return {
		type: model.type,
		direction,
		width: 32,
		height: 32,
		nodes: [],
		labels: [],
		frames: [],
		edges: [],
		ranks: [],
		warnings: ["图里没有节点"],
		model
	};
	const layoutClusterTitle = (cluster, maxWidth) => {
		cluster.titleLines = wrapText(cluster.title, maxWidth, FONT.frame, measure);
		if (!cluster.titleLines.length && cluster.model.icon) cluster.titleLines = [""];
		cluster.titleW = maxWidthOf(cluster.titleLines, FONT.frame, measure) + (cluster.model.icon ? 22 : 0);
		cluster.titleBand = 10 + cluster.titleLines.length * 17 + (cluster.descLines.length ? 4 + cluster.descLines.length * 16 : 0) + 8;
	};
	for (const sg of model.subgraphs) {
		const cluster = {
			id: sg.id,
			model: sg,
			parent: null,
			children: [],
			seq: sg.seq,
			depth: sg.depth,
			title: sg.title ?? sg.id,
			titleLines: [],
			descLines: [],
			class: sg.class || null
		};
		for (const desc of sg.desc || []) cluster.descLines.push(...wrapText(desc, 180, FONT.body, measure));
		cluster.descW = maxWidthOf(cluster.descLines, FONT.body, measure);
		layoutClusterTitle(cluster, 200);
		clusters.set(cluster.id, cluster);
	}
	for (const cluster of clusters.values()) {
		cluster.parent = (cluster.model.parent ? clusters.get(cluster.model.parent) : root) || root;
		cluster.parent.children.push(cluster);
	}
	const sortChildren = (item) => {
		item.children.sort((a, b) => a.seq - b.seq);
		for (const child of item.children) sortChildren(child);
	};
	sortChildren(root);
	for (const item of realItems) item.cluster = item.parent ? clusters.get(item.parent) || root : root;
	const isDescendantOf = (cluster, ancestor) => {
		for (let current = cluster; current; current = current.parent) if (current === ancestor) return true;
		return false;
	};
	const membersOf = (frame) => realItems.filter((item) => isDescendantOf(item.cluster, frame));
	const isFrameId = (id) => clusters.has(id) && !nodeById.has(id);
	const clusterChain = (cluster) => {
		const chain = [];
		for (let current = cluster; current; current = current.parent) chain.push(current);
		return chain;
	};
	const frameEntry = (frame) => {
		const members = membersOf(frame);
		if (!members.length) return null;
		const start = members.find((item) => item.node.kind === "start" && item.parent === frame.id);
		if (start) return start;
		const memberIds = new Set(members.map((item) => item.id));
		const hasInternalIn = (id) => model.edges.some((edge) => edge.to === id && memberIds.has(edge.from) && !edge.toFrame && !edge.fromFrame);
		return members.find((item) => !hasInternalIn(item.id)) || members[0];
	};
	const frameExit = (frame) => {
		const members = membersOf(frame);
		if (!members.length) return null;
		const end = members.find((item) => item.node.kind === "end" && item.parent === frame.id);
		if (end) return end;
		const memberIds = new Set(members.map((item) => item.id));
		const hasInternalOut = (id) => model.edges.some((edge) => edge.from === id && memberIds.has(edge.to) && !edge.toFrame && !edge.fromFrame);
		const reversed = [...members].reverse();
		return reversed.find((item) => !hasInternalOut(item.id)) || reversed[0];
	};
	const layoutEdges = [];
	const inward = [];
	for (const edge of model.edges) {
		const fromFrame = isFrameId(edge.from);
		const toFrame = isFrameId(edge.to);
		edge.fromFrame = fromFrame;
		edge.toFrame = toFrame;
		if (edge.from === edge.to && fromFrame && toFrame) {
			edge.skip = true;
			warnings.push(`自环子图 ${edge.from} 暂不绘制`);
			continue;
		}
		if (edge.from === edge.to && !fromFrame && !toFrame) continue;
		const fromItem = fromFrame ? frameExit(clusters.get(edge.from)) : realById.get(edge.from);
		const toItem = toFrame ? frameEntry(clusters.get(edge.to)) : realById.get(edge.to);
		if (!fromItem || !toItem) {
			edge.skip = true;
			if (fromFrame && !membersOf(clusters.get(edge.from)).length) warnings.push(`空子图 ${edge.from} 的连线已跳过`);
			if (toFrame && !membersOf(clusters.get(edge.to)).length) warnings.push(`空子图 ${edge.to} 的连线已跳过`);
			continue;
		}
		if (model.type === "er" && fromFrame !== toFrame) {
			const frame = clusters.get(fromFrame ? edge.from : edge.to);
			const member = fromFrame ? toItem : fromItem;
			if (isDescendantOf(member.cluster, frame)) {
				inward.push({
					edge,
					frame,
					member,
					fromFrame,
					toFrame
				});
				continue;
			}
		}
		if (fromItem === toItem) {
			edge.skip = true;
			continue;
		}
		const fromChain = fromFrame ? clusterChain(clusters.get(edge.from).parent) : clusterChain(realById.get(edge.from).cluster);
		const toChain = toFrame ? clusterChain(clusters.get(edge.to).parent) : clusterChain(realById.get(edge.to).cluster);
		const ownerSet = new Set(toChain);
		const owner = fromChain.find((cluster) => ownerSet.has(cluster)) || root;
		layoutEdges.push({
			edge,
			fromItem,
			toItem,
			fromFrame,
			toFrame,
			owner,
			minlen: 1 + (edge.extra || 0),
			reversed: false,
			chain: null,
			start: null,
			end: null,
			segments: []
		});
	}
	const allItems = [...realItems];
	for (const frame of clusters.values()) if (!realItems.some((item) => isDescendantOf(item.cluster, frame))) warnings.push(`空子图 ${frame.id} 未绘制`);
	const out = new Map(realItems.map((item) => [item, []]));
	const inn = new Map(realItems.map((item) => [item, []]));
	for (const le of layoutEdges) {
		out.get(le.fromItem).push(le);
		inn.get(le.toItem).push(le);
	}
	const color = /* @__PURE__ */ new Map();
	const visit = (item) => {
		color.set(item, 1);
		for (const le of out.get(item)) {
			const target = le.toItem;
			const state = color.get(target) || 0;
			if (state === 1) le.reversed = true;
			else if (state === 0) visit(target);
		}
		color.set(item, 2);
	};
	for (const item of realItems) if (!color.get(item)) visit(item);
	for (const le of layoutEdges) if (le.reversed) {
		const swap = le.fromItem;
		le.fromItem = le.toItem;
		le.toItem = swap;
	}
	for (const item of realItems) {
		out.set(item, []);
		inn.set(item, []);
	}
	for (const le of layoutEdges) {
		out.get(le.fromItem).push(le);
		inn.get(le.toItem).push(le);
	}
	const indeg = new Map(realItems.map((item) => [item, 0]));
	for (const le of layoutEdges) indeg.set(le.toItem, indeg.get(le.toItem) + 1);
	const queue = realItems.filter((item) => indeg.get(item) === 0);
	const topo = [];
	while (queue.length) {
		const item = queue.shift();
		topo.push(item);
		for (const le of out.get(item)) {
			indeg.set(le.toItem, indeg.get(le.toItem) - 1);
			if (indeg.get(le.toItem) === 0) queue.push(le.toItem);
		}
	}
	if (topo.length < realItems.length) {
		for (const item of realItems) if (!topo.includes(item)) topo.push(item);
	}
	const rank = new Map(realItems.map((item) => [item, 0]));
	for (const item of topo) for (const le of out.get(item)) rank.set(le.toItem, Math.max(rank.get(le.toItem), rank.get(item) + le.minlen));
	const LABELLED_RANK_WEIGHT = 2;
	const edgeRankWeight = (le) => (le.edge.label ? LABELLED_RANK_WEIGHT : 1) * (model.type === "flowchart" && model.variant !== "agentflow" && le.fromItem.cluster !== root && le.fromItem.cluster === le.toItem.cluster ? 2 : 1);
	/** 加权中位数；累计权重正好落在中点时取两侧值的平均，等权时即普通中位数；调用方再四舍五入为整数层号。 */
	const weightedRankMedian = (entries) => {
		if (!entries.length) return 0;
		const sorted = [...entries].sort((a, b) => a.value - b.value || a.weight - b.weight);
		const total = sorted.reduce((sum, entry) => sum + entry.weight, 0);
		let acc = 0;
		let lower = sorted[0].value;
		for (const entry of sorted) {
			acc += entry.weight;
			if (acc >= total / 2 - 1e-9) {
				lower = entry.value;
				break;
			}
		}
		acc = 0;
		let upper = sorted[sorted.length - 1].value;
		for (const entry of sorted) {
			acc += entry.weight;
			if (acc > total / 2 + 1e-9) {
				upper = entry.value;
				break;
			}
		}
		return (lower + upper) / 2;
	};
	for (let iter = 0; iter < 4; iter += 1) {
		const order = iter % 2 ? [...topo].reverse() : topo;
		for (const item of order) {
			const preds = inn.get(item).map((le) => rank.get(le.fromItem) + le.minlen);
			const succs = out.get(item).map((le) => rank.get(le.toItem) - le.minlen);
			const lower = preds.length ? Math.max(...preds) : 0;
			const upper = succs.length ? Math.min(...succs) : Infinity;
			if (upper < lower) continue;
			const entries = [...inn.get(item).map((le) => ({
				value: rank.get(le.fromItem) + le.minlen,
				weight: edgeRankWeight(le)
			})), ...out.get(item).map((le) => ({
				value: rank.get(le.toItem) - le.minlen,
				weight: edgeRankWeight(le)
			}))];
			const desired = Math.round(weightedRankMedian(entries));
			const next = Math.max(lower, Math.min(upper, Number.isFinite(desired) ? desired : lower));
			rank.set(item, next);
		}
	}
	if (inward.length) {
		const banks = /* @__PURE__ */ new Map();
		const before = direction === "BT";
		const frames = [...new Set(inward.map((link) => link.frame))].sort((a, b) => b.depth - a.depth);
		for (const frame of frames) {
			const ranks = membersOf(frame).map((item) => rank.get(item));
			const at = before ? Math.min(...ranks) : Math.max(...ranks) + 1;
			for (const [item, r] of rank) if (r >= at) rank.set(item, r + 1);
			const block = isLR ? {
				w: 1,
				h: ER_STUB
			} : {
				w: ER_STUB,
				h: 1
			};
			const bank = measureNode({
				id: frame.id,
				label: "",
				parent: frame.id,
				seq: frame.seq,
				block
			});
			bank.cluster = frame;
			bank.boundary = true;
			banks.set(frame, bank);
			rank.set(bank, at);
			realItems.push(bank);
			allItems.push(bank);
		}
		for (const { edge, frame, member, fromFrame, toFrame } of inward) {
			const bank = banks.get(frame);
			layoutEdges.push({
				edge,
				fromFrame,
				toFrame,
				owner: frame,
				reversed: fromFrame !== before,
				fromItem: before ? bank : member,
				toItem: before ? member : bank
			});
		}
		layoutEdges.sort((a, b) => a.edge.seq - b.edge.seq);
	}
	let minRank = Math.min(...realItems.map((item) => rank.get(item)));
	if (!Number.isFinite(minRank)) minRank = 0;
	for (const item of realItems) item.rank = (rank.get(item) - minRank) * 2;
	const frameRankRanges = /* @__PURE__ */ new Map();
	for (const cluster of clusters.values()) {
		const members = realItems.filter((item) => isDescendantOf(item.cluster, cluster));
		if (!members.length) continue;
		frameRankRanges.set(cluster.id, {
			top: Math.min(...members.map((item) => item.rank)),
			bottom: Math.max(...members.map((item) => item.rank))
		});
	}
	let dummySeq = 1e5;
	const dummyItems = [];
	for (const le of layoutEdges) {
		const a = le.fromItem;
		const b = le.toItem;
		const span = b.rank - a.rank;
		if (span <= 0) {
			le.edge.skip = true;
			continue;
		}
		const chain = [a];
		let labelRank = le.edge.label || le.edge.icon ? a.rank + Math.max(1, Math.floor(span / 2)) : -1;
		if (le.edge.label && (le.fromFrame || le.toFrame)) {
			const candidates = [];
			const lowIsFrame = le.reversed ? le.toFrame : le.fromFrame;
			const highIsFrame = le.reversed ? le.fromFrame : le.toFrame;
			const lowFrameId = le.reversed ? le.edge.to : le.edge.from;
			const highFrameId = le.reversed ? le.edge.from : le.edge.to;
			if (lowIsFrame) {
				const range = frameRankRanges.get(lowFrameId);
				if (range && b.rank < range.top) candidates.push(b.rank + Math.max(1, Math.floor((range.top - b.rank) / 2)));
				else if (range && b.rank > range.bottom) candidates.push(range.bottom + Math.max(1, Math.floor((b.rank - range.bottom) / 2)));
			}
			if (highIsFrame) {
				const range = frameRankRanges.get(highFrameId);
				if (range && a.rank < range.top) candidates.push(a.rank + Math.max(1, Math.floor((range.top - a.rank) / 2)));
				else if (range && a.rank > range.bottom) candidates.push(range.bottom + Math.max(1, Math.floor((a.rank - range.bottom) / 2)));
			}
			const valid = candidates.filter((rank) => rank > a.rank && rank < b.rank);
			if (valid.length) labelRank = valid[0];
		}
		for (let r = a.rank + 1; r < b.rank; r += 1) {
			const isLabel = r === labelRank;
			let tw = 4;
			let th = 4;
			let labelLines = [];
			if (isLabel) {
				labelLines = wrapText(le.edge.label, 160, FONT.label, measure);
				if (!labelLines.length && le.edge.icon) labelLines = [""];
				tw = Math.max(26, maxWidthOf(labelLines, FONT.label, measure) + 10 + (le.edge.icon ? 22 : 0));
				th = Math.max(18, labelLines.length * 16 + 6);
			}
			const item = {
				kind: isLabel ? "label" : "dummy",
				id: `@@${le.edge.seq}:${r}`,
				seq: dummySeq++,
				rank: r,
				edge: le.edge,
				owner: le.owner,
				cluster: le.owner,
				tw,
				th,
				bw: isLR ? th : tw,
				bh: isLR ? tw : th,
				labelLines,
				offsetCross: 0,
				up: [],
				down: []
			};
			dummyItems.push(item);
			chain.push(item);
			allItems.push(item);
		}
		chain.push(b);
		le.chain = chain;
		for (let i = 0; i < chain.length - 1; i += 1) {
			chain[i].down.push(chain[i + 1]);
			chain[i + 1].up.push(chain[i]);
		}
	}
	if (model.type === "er") for (const item of realItems) {
		const span = (Math.max(item.up.length, item.down.length) - 1) * ER_PORT_SPACING / .96;
		const extra = span - (isLR ? item.th : item.tw);
		if (extra <= 0) continue;
		item.bw += extra;
		if (isLR) item.th = span;
		else item.tw = span;
	}
	const rankItems = /* @__PURE__ */ new Map();
	for (const item of allItems) {
		if (!rankItems.has(item.rank)) rankItems.set(item.rank, []);
		rankItems.get(item.rank).push(item);
	}
	for (const [r, items] of rankItems) {
		items.sort((a, b) => a.seq - b.seq);
		rankItems.set(r, items);
	}
	const maxRank = Math.max(...rankItems.keys());
	const clusterItemsAtRank = (cluster, r) => (rankItems.get(r) || []).filter((item) => isDescendantOf(item.cluster, cluster));
	const childPresentAt = (child, r) => {
		const range = frameRankRanges.get(child.id);
		return Boolean(range) && r >= range.top && r <= range.bottom;
	};
	const buildOrder = (cluster, r, bc) => {
		const direct = (rankItems.get(r) || []).filter((item) => item.cluster === cluster);
		const children = cluster.children.filter((child) => childPresentAt(child, r));
		const childBC = /* @__PURE__ */ new Map();
		for (const child of children) {
			const childItems = clusterItemsAtRank(child, r);
			if (childItems.length) {
				childBC.set(child, childItems.reduce((sum, item) => sum + (bc.get(item) ?? 0), 0) / childItems.length);
				continue;
			}
			const range = frameRankRanges.get(child.id);
			let fallback = 0;
			for (let delta = 1; range && delta <= range.bottom - range.top; delta += 1) {
				const found = [r - delta, r + delta].filter((rank) => rank >= range.top && rank <= range.bottom).map((rank) => (rankItems.get(rank) || []).filter((item) => isDescendantOf(item.cluster, child))).find((list) => list.length > 0);
				if (!found) continue;
				const known = found.map((item) => bc.get(item)).filter((value) => value != null);
				if (known.length) fallback = known.reduce((sum, value) => sum + value, 0) / known.length;
				else {
					const list = rankItems.get(found[0].rank) || [];
					fallback = found.reduce((sum, item) => sum + list.indexOf(item), 0) / found.length;
				}
				break;
			}
			childBC.set(child, fallback);
		}
		direct.sort((a, b) => (bc.get(a) ?? 0) - (bc.get(b) ?? 0) || a.seq - b.seq);
		const gaps = Array.from({ length: children.length + 1 }, () => []);
		for (const item of direct) {
			let gap = 0;
			for (const child of children) if ((bc.get(item) ?? 0) > (childBC.get(child) ?? 0)) gap += 1;
			item.gapIndex = gap;
			gaps[gap].push(item);
		}
		const result = [];
		for (let g = 0; g <= children.length; g += 1) {
			result.push(...gaps[g]);
			if (g < children.length) result.push(...buildOrder(children[g], r, bc));
		}
		return result;
	};
	const orderRank = (r, side) => {
		const items = rankItems.get(r) || [];
		if (!items.length) return;
		const current = new Map(items.map((item, index) => [item, index]));
		const adjacent = rankItems.get(side === "up" ? r - 1 : r + 1) || [];
		const adjacentIndex = new Map(adjacent.map((item, index) => [item, index]));
		const bc = /* @__PURE__ */ new Map();
		for (const item of items) {
			const neighbors = (side === "up" ? item.up : item.down).map((neighbor) => adjacentIndex.get(neighbor)).filter((index) => index != null);
			bc.set(item, neighbors.length ? neighbors.reduce((sum, index) => sum + index, 0) / neighbors.length : current.get(item) ?? 0);
		}
		const next = buildOrder(root, r, bc);
		if (next.length !== items.length) return;
		rankItems.set(r, next);
	};
	for (let iter = 0; iter < 4; iter += 1) {
		for (let r = 1; r <= maxRank; r += 1) orderRank(r, "up");
		for (let r = maxRank - 1; r >= 0; r -= 1) orderRank(r, "down");
	}
	const linksBetween = (r) => {
		const top = rankItems.get(r) || [];
		const bottom = rankItems.get(r + 1) || [];
		const topIndex = new Map(top.map((item, index) => [item, index]));
		const bottomIndex = new Map(bottom.map((item, index) => [item, index]));
		const links = [];
		for (const item of top) for (const neighbor of item.down) if (neighbor.rank === r + 1) links.push([topIndex.get(item), bottomIndex.get(neighbor)]);
		return links;
	};
	const crossings = (r) => {
		if (r < 0 || r >= maxRank) return 0;
		const links = linksBetween(r);
		let count = 0;
		for (let i = 0; i < links.length; i += 1) for (let j = i + 1; j < links.length; j += 1) if ((links[i][0] - links[j][0]) * (links[i][1] - links[j][1]) < 0) count += 1;
		return count;
	};
	for (let pass = 0; pass < 2; pass += 1) for (let r = 0; r <= maxRank; r += 1) {
		const items = rankItems.get(r);
		if (!items) continue;
		for (let i = 0; i < items.length - 1; i += 1) {
			const a = items[i];
			const b = items[i + 1];
			if (a.cluster !== b.cluster || (a.gapIndex || 0) !== (b.gapIndex || 0)) continue;
			const before = crossings(r - 1) + crossings(r);
			items[i] = b;
			items[i + 1] = a;
			if (crossings(r - 1) + crossings(r) < before) {} else {
				items[i] = a;
				items[i + 1] = b;
			}
		}
	}
	for (let pass = 0; pass < 2; pass += 1) for (let r = 0; r <= maxRank; r += 1) {
		const items = rankItems.get(r);
		if (!items) continue;
		for (let i = 0; i < items.length - 1; i += 1) {
			const a = items[i];
			const b = items[i + 1];
			if (a.kind !== "node" || b.kind !== "node") continue;
			if (a.cluster !== b.cluster || (a.gapIndex || 0) !== (b.gapIndex || 0)) continue;
			if (a.seq < b.seq) continue;
			const before = crossings(r - 1) + crossings(r);
			items[i] = b;
			items[i + 1] = a;
			if (crossings(r - 1) + crossings(r) <= before) continue;
			items[i] = a;
			items[i + 1] = b;
		}
	}
	const clusterGap = 20;
	const rankSegments = (cluster, r) => {
		const active = [];
		cluster.children.forEach((child, index) => {
			if (childPresentAt(child, r)) active.push(index);
		});
		const segments = [];
		for (let s = 0; s <= active.length; s += 1) segments.push({
			gStart: s === 0 ? 0 : active[s - 1] + 1,
			gEnd: s === active.length ? cluster.children.length : active[s],
			leftChild: s === 0 ? null : active[s - 1],
			rightChild: s === active.length ? null : active[s]
		});
		return segments;
	};
	const segmentNatural = (list) => list.reduce((sum, item, index) => sum + item.bw + (index ? hgap(list[index - 1], item) : 0), 0);
	const computeWidths = (cluster) => {
		for (const child of cluster.children) computeWidths(child);
		const children = cluster.children;
		const gapWidths = Array.from({ length: children.length + 1 }, () => 0);
		const singles = [];
		const multis = [];
		for (const [r, items] of rankItems) {
			const segments = rankSegments(cluster, r);
			const byGap = /* @__PURE__ */ new Map();
			for (const item of items) {
				if (item.cluster !== cluster) continue;
				const gap = item.gapIndex || 0;
				if (!byGap.has(gap)) byGap.set(gap, []);
				byGap.get(gap).push(item);
			}
			for (const [gap, list] of byGap) {
				const entry = {
					...segments[gap] || segments[segments.length - 1],
					natural: segmentNatural(list)
				};
				if (entry.gStart === entry.gEnd) singles.push(entry);
				else multis.push(entry);
			}
		}
		for (const seg of singles) gapWidths[seg.gStart] = Math.max(gapWidths[seg.gStart], seg.natural);
		const spanOf = (seg) => {
			let width = 0;
			let bands = 0;
			for (let g = seg.gStart; g <= seg.gEnd; g += 1) {
				if (gapWidths[g] <= 0) continue;
				width += gapWidths[g];
				bands += 1;
			}
			for (let c = seg.gStart; c < seg.gEnd; c += 1) {
				width += children[c].width;
				bands += 1;
			}
			return width + clusterGap * Math.max(0, bands - 1);
		};
		const ordered = multis.map((seg) => ({
			...seg,
			span: spanOf(seg)
		})).sort((a, b) => a.span - b.span || a.gStart - b.gStart || a.gEnd - b.gEnd || a.natural - b.natural);
		for (const seg of ordered) for (let guard = 0; guard < 8; guard += 1) {
			const span = spanOf(seg);
			if (seg.natural <= span + 1e-9) break;
			const count = seg.gEnd - seg.gStart + 1;
			const add = (seg.natural - span) / count;
			for (let g = seg.gStart; g <= seg.gEnd; g += 1) gapWidths[g] += add;
		}
		const slots = [];
		for (let g = 0; g <= children.length; g += 1) {
			if (gapWidths[g] > 0) slots.push({
				kind: "gap",
				gap: g,
				width: gapWidths[g]
			});
			if (g < children.length) slots.push({
				kind: "child",
				child: children[g],
				width: children[g].width
			});
		}
		const contentWidth = slots.reduce((sum, slot, index) => sum + slot.width + (index ? clusterGap : 0), 0);
		if (cluster !== root && contentWidth > 200) layoutClusterTitle(cluster, contentWidth);
		let width;
		if (cluster === root) width = contentWidth;
		else {
			const crossTitle = isLR ? cluster.titleBand : 0;
			const titleMin = isLR || contentWidth > 200 ? 0 : cluster.titleW + 28;
			width = Math.max(contentWidth + 28 + crossTitle, titleMin);
		}
		cluster.contentWidth = contentWidth;
		cluster.gapWidths = gapWidths;
		cluster.slots = slots;
		cluster.width = width;
	};
	computeWidths(root);
	const placeCluster = (cluster, left) => {
		cluster.left = left;
		const pad = cluster === root ? 0 : FRAME_PAD;
		const titleBand = isLR && cluster !== root ? cluster.titleBand : 0;
		const innerLeft = left + pad + titleBand;
		const innerWidth = cluster.width - pad * 2 - titleBand;
		cluster.innerLeft = innerLeft;
		let cursor = innerLeft + Math.max(0, (innerWidth - cluster.contentWidth) / 2);
		const contentLeft = cursor;
		const contentRight = contentLeft + cluster.contentWidth;
		cluster.slots.forEach((slot, index) => {
			slot.left = cursor;
			if (slot.kind === "child") placeCluster(slot.child, cursor);
			cursor += slot.width + (index < cluster.slots.length - 1 ? clusterGap : 0);
		});
		for (const [r, items] of rankItems) {
			const segments = rankSegments(cluster, r);
			const byGap = /* @__PURE__ */ new Map();
			for (const item of items) {
				if (item.cluster !== cluster) continue;
				const gap = item.gapIndex || 0;
				if (!byGap.has(gap)) byGap.set(gap, []);
				byGap.get(gap).push(item);
			}
			for (const [gap, list] of byGap) {
				const seg = segments[gap] || segments[segments.length - 1];
				const leftChild = seg.leftChild == null ? null : cluster.children[seg.leftChild];
				const rightChild = seg.rightChild == null ? null : cluster.children[seg.rightChild];
				const slotLeft = leftChild ? leftChild.left + leftChild.width + clusterGap : contentLeft;
				const slotRight = Math.max(slotLeft, rightChild ? rightChild.left - clusterGap : contentRight);
				const natural = segmentNatural(list);
				let x = slotLeft + Math.max(0, (slotRight - slotLeft - natural) / 2);
				list.forEach((item, index) => {
					item.slotLeft = slotLeft;
					item.slotRight = slotRight;
					item.frameOnLeft = Boolean(leftChild);
					item.frameOnRight = Boolean(rightChild);
					item.centerX = x + item.bw / 2;
					if (index < list.length - 1) x += item.bw + hgap(item, list[index + 1]);
				});
			}
		}
	};
	placeCluster(root, 0);
	const anchorX = (item) => item.centerX + (item.offsetCross || 0);
	const segmentGroups = [];
	for (const [r, items] of rankItems) {
		const groups = /* @__PURE__ */ new Map();
		for (const item of items) {
			const key = `${item.cluster.id ?? "@root"}#${item.gapIndex || 0}`;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(item);
		}
		for (const list of groups.values()) segmentGroups.push({
			rank: r,
			items: list
		});
	}
	for (let iter = 0; iter < 8; iter += 1) {
		const down = iter % 2 === 0;
		const ranks = down ? [...rankItems.keys()].sort((a, b) => a - b) : [...rankItems.keys()].sort((a, b) => b - a);
		for (const r of ranks) for (const group of segmentGroups) {
			if (group.rank !== r) continue;
			const items = group.items;
			const desired = items.map((item) => {
				const neighbors = (down ? item.up : item.down).map(anchorX);
				if (!neighbors.length) return item.centerX;
				return neighbors.reduce((sum, value) => sum + value, 0) / neighbors.length - (item.offsetCross || 0);
			});
			let cursor = items[0].slotLeft;
			for (let i = 0; i < items.length; i += 1) {
				const item = items[i];
				const min = (i === 0 ? item.slotLeft : cursor) + item.bw / 2;
				const max = item.slotRight - item.bw / 2;
				let center = Number.isFinite(desired[i]) ? desired[i] : min;
				center = Math.max(min, Math.min(max, center));
				item.centerX = center;
				cursor = center + item.bw / 2 + (i < items.length - 1 ? hgap(item, items[i + 1]) : 0);
			}
			let limit = items[items.length - 1].slotRight;
			for (let i = items.length - 1; i >= 0; i -= 1) {
				const item = items[i];
				const max = (i === items.length - 1 ? item.slotRight : limit) - item.bw / 2;
				const min = item.slotLeft + item.bw / 2;
				item.centerX = Math.max(min, Math.min(max, item.centerX));
				limit = item.centerX - item.bw / 2 - (i > 0 ? hgap(items[i - 1], item) : 0);
			}
		}
	}
	const omegaOf = (a, b) => {
		const aVirtual = a.kind !== "real";
		const bVirtual = b.kind !== "real";
		if (aVirtual && bVirtual) return 8;
		if (aVirtual || bVirtual) return 2;
		return 1;
	};
	const segmentEntry = /* @__PURE__ */ new Map();
	for (const group of segmentGroups) group.items.forEach((item, index) => segmentEntry.set(item, {
		group,
		index
	}));
	const freeInterval = (item) => {
		const entry = segmentEntry.get(item);
		const items = entry.group.items;
		let min = item.slotLeft + item.bw / 2;
		let max = item.slotRight - item.bw / 2;
		if (entry.index > 0) {
			const prev = items[entry.index - 1];
			min = Math.max(min, prev.centerX + prev.bw / 2 + hgap(prev, item) + item.bw / 2);
		}
		if (entry.index < items.length - 1) {
			const next = items[entry.index + 1];
			max = Math.min(max, next.centerX - next.bw / 2 - hgap(item, next) - item.bw / 2);
		}
		return min <= max ? {
			min,
			max
		} : {
			min: item.centerX,
			max: item.centerX
		};
	};
	const weightedMedian = (entries) => {
		const sorted = [...entries].sort((a, b) => a.value - b.value || b.weight - a.weight);
		const total = sorted.reduce((sum, entry) => sum + entry.weight, 0);
		let acc = 0;
		for (const entry of sorted) {
			acc += entry.weight;
			if (acc >= total / 2 - 1e-9) return entry.value;
		}
		return sorted[sorted.length - 1].value;
	};
	const clampTo = (value, interval) => Math.max(interval.min, Math.min(interval.max, value));
	const incidentCost = (item, centerX) => {
		const anchor = centerX + (item.offsetCross || 0);
		let cost = 0;
		for (const neighbor of item.up) cost += omegaOf(item, neighbor) * Math.abs(anchor - anchorX(neighbor));
		for (const neighbor of item.down) cost += omegaOf(item, neighbor) * Math.abs(anchor - anchorX(neighbor));
		return cost;
	};
	const chainCost = (chain, overrides) => {
		let cost = 0;
		for (let i = 0; i < chain.length - 1; i += 1) {
			const a = chain[i];
			const b = chain[i + 1];
			const ax = overrides && overrides.has(a) ? overrides.get(a) : anchorX(a);
			const bx = overrides && overrides.has(b) ? overrides.get(b) : anchorX(b);
			cost += omegaOf(a, b) * Math.abs(ax - bx);
		}
		return cost;
	};
	const trySingleMove = (item) => {
		const neighbors = [...item.up, ...item.down];
		if (!neighbors.length) return false;
		const median = weightedMedian(neighbors.map((neighbor) => ({
			value: anchorX(neighbor),
			weight: omegaOf(item, neighbor)
		})));
		const target = clampTo(median - (item.offsetCross || 0), freeInterval(item));
		if (Math.abs(target - item.centerX) < .01) return false;
		const before = incidentCost(item, item.centerX);
		if (incidentCost(item, target) > before - .01) return false;
		item.centerX = target;
		return true;
	};
	const runInterval = (items) => {
		let min = -Infinity;
		let max = Infinity;
		for (const item of items) {
			const interval = freeInterval(item);
			min = Math.max(min, interval.min);
			max = Math.min(max, interval.max);
			if (min > max + 1e-9) return null;
		}
		return {
			min,
			max
		};
	};
	const tryChainMove = (le) => {
		const chain = le.chain;
		if (!chain || chain.length < 3) return false;
		const members = chain.slice(1, -1);
		if (!members.every((item) => segmentEntry.has(item))) return false;
		const before = chainCost(chain, null);
		const all = runInterval(members);
		if (all) {
			const low = anchorX(chain[0]);
			const high = anchorX(chain[chain.length - 1]);
			const mean = members.reduce((sum, item) => sum + anchorX(item), 0) / members.length;
			const best = {
				min: Math.max(all.min, Math.min(low, high)),
				max: Math.min(all.max, Math.max(low, high))
			};
			let target;
			if (best.min <= best.max) target = clampTo(mean, best);
			else if (all.max < Math.min(low, high)) target = all.max;
			else target = all.min;
			const overrides = new Map(members.map((item) => [item, target]));
			if (chainCost(chain, overrides) > before - .01) return false;
			for (const item of members) item.centerX = target;
			return true;
		}
		let prefix = 0;
		while (prefix < members.length && runInterval(members.slice(0, prefix + 1))) prefix += 1;
		let suffix = 0;
		while (suffix < members.length && runInterval(members.slice(members.length - suffix - 1))) suffix += 1;
		if (prefix + suffix > members.length) {
			if (prefix >= suffix) suffix = members.length - prefix;
			else prefix = members.length - suffix;
		}
		let moved = false;
		const alignRun = (items, outside) => {
			if (items.length < 2) return false;
			const interval = runInterval(items);
			if (!interval) return false;
			const leftmost = members.indexOf(items[0]);
			const nextItem = leftmost > 0 ? members[leftmost - 1] : members[leftmost + items.length];
			const entries = [{
				value: anchorX(outside),
				weight: 2
			}];
			if (nextItem) entries.push({
				value: anchorX(nextItem),
				weight: 8
			});
			const target = clampTo(weightedMedian(entries), interval);
			const overrides = new Map(items.map((item) => [item, target]));
			if (chainCost(chain, overrides) > chainCost(chain, null) - .01) return false;
			for (const item of items) item.centerX = target;
			return true;
		};
		if (prefix >= 2) moved = alignRun(members.slice(0, prefix), chain[0]) || moved;
		if (suffix >= 2) moved = alignRun(members.slice(members.length - suffix), chain[chain.length - 1]) || moved;
		return moved;
	};
	for (let pass = 0; pass < 40; pass += 1) {
		let accepted = false;
		for (const [, items] of [...rankItems.entries()].sort((a, b) => a[0] - b[0])) for (const item of items) if (trySingleMove(item)) accepted = true;
		for (const le of layoutEdges) if (tryChainMove(le)) accepted = true;
		if (!accepted) break;
	}
	const edgeOfItem = /* @__PURE__ */ new Map();
	for (const le of layoutEdges) {
		if (!le.chain) continue;
		for (const item of le.chain) edgeOfItem.set(item, le);
	}
	const realAtRank = /* @__PURE__ */ new Map();
	for (const item of realItems) {
		if (!realAtRank.has(item.rank)) realAtRank.set(item.rank, []);
		realAtRank.get(item.rank).push(item);
	}
	const separateGap = (items) => {
		if (!items.length) return;
		let cursor = items[0].slotLeft;
		for (let i = 0; i < items.length; i += 1) {
			const item = items[i];
			const min = (i === 0 ? item.slotLeft : cursor) + item.bw / 2;
			const max = item.slotRight - item.bw / 2;
			item.centerX = Math.max(min, Math.min(max, item.centerX));
			cursor = item.centerX + item.bw / 2 + (i < items.length - 1 ? hgap(item, items[i + 1]) : 0);
		}
		let limit = items[items.length - 1].slotRight;
		for (let i = items.length - 1; i >= 0; i -= 1) {
			const item = items[i];
			const max = (i === items.length - 1 ? item.slotRight : limit) - item.bw / 2;
			const min = item.slotLeft + item.bw / 2;
			item.centerX = Math.max(min, Math.min(max, item.centerX));
			limit = item.centerX - item.bw / 2 - (i > 0 ? hgap(items[i - 1], item) : 0);
		}
	};
	for (let pass = 0; pass < 4; pass += 1) {
		for (const dummy of dummyItems) {
			if (dummy.kind !== "dummy") continue;
			for (const rank of [dummy.rank - 1, dummy.rank + 1]) {
				const neighborsAtRank = (rank < dummy.rank ? dummy.up : dummy.down).filter((item) => item.rank === rank);
				if (!neighborsAtRank.length) continue;
				for (const node of realAtRank.get(rank) || []) {
					if (neighborsAtRank.includes(node)) continue;
					const center = node.centerX + (node.offsetCross || 0);
					const half = (isLR ? node.th : node.tw) / 2 + 14;
					if (Math.abs(dummy.centerX - center) >= half) continue;
					const target = neighborsAtRank.map((item) => item.centerX + (item.offsetCross || 0)).reduce((sum, value) => sum + value, 0) / neighborsAtRank.length < center ? center - half : center + half;
					const le = edgeOfItem.get(dummy);
					const members = le && le.chain ? le.chain.slice(1, -1) : [dummy];
					const interval = runInterval(members);
					if (!interval) continue;
					const x = clampTo(target, interval);
					if (Math.abs(x - dummy.centerX) < .01) continue;
					for (const member of members) member.centerX = x;
				}
			}
		}
		for (const group of segmentGroups) separateGap(group.items);
	}
	if (model.type === "er") for (let pass = 0; pass < 40; pass += 1) {
		let accepted = false;
		for (const [, items] of [...rankItems.entries()].sort((a, b) => a[0] - b[0])) for (const item of items) if (trySingleMove(item)) accepted = true;
		for (const le of layoutEdges) if (tryChainMove(le)) accepted = true;
		if (!accepted) break;
	}
	else {
		const beforeAlign = /* @__PURE__ */ new Map();
		for (const items of rankItems.values()) for (const item of items) beforeAlign.set(item, item.centerX);
		{
			const linkKey = (a, b) => `${a.seq}>${b.seq}`;
			const linkInfo = /* @__PURE__ */ new Map();
			for (const le of layoutEdges) {
				if (!le.chain) continue;
				for (let i = 0; i + 1 < le.chain.length; i += 1) linkInfo.set(linkKey(le.chain[i], le.chain[i + 1]), le);
			}
			const isBackLink = (le) => Boolean(le && le.reversed);
			const styleRank = (le) => {
				const style = le && le.edge ? le.edge.style : null;
				if (style === "dotted") return 2;
				if (style === "dashed") return 1;
				return 0;
			};
			const ranksAsc = [...rankItems.keys()].sort((a, b) => a - b);
			const upsOf = (item) => item.up.filter((up) => up.rank === item.rank - 1);
			const downsOf = (item) => item.down.filter((down) => down.rank === item.rank + 1);
			const level = /* @__PURE__ */ new Map();
			for (const r of ranksAsc) for (const item of rankItems.get(r) || []) {
				const ups = upsOf(item);
				level.set(item, ups.length ? Math.max(...ups.map((up) => level.get(up) + 1)) : 0);
			}
			const height = /* @__PURE__ */ new Map();
			for (const r of [...ranksAsc].reverse()) for (const item of rankItems.get(r) || []) {
				const downs = downsOf(item);
				height.set(item, downs.length ? Math.max(...downs.map((down) => height.get(down) + 1)) : 0);
			}
			const totalSpan = Math.max(0, ...height.values());
			const onLongest = (up, item) => level.get(up) + 1 + height.get(item) >= totalSpan ? 0 : 1;
			const primaryUp = /* @__PURE__ */ new Map();
			const balancedIn = /* @__PURE__ */ new Map();
			for (const r of ranksAsc) {
				if (r === 0) continue;
				for (const item of rankItems.get(r) || []) {
					const ups = upsOf(item);
					if (!ups.length) {
						primaryUp.set(item, null);
						continue;
					}
					const scored = ups.filter((up) => !isBackLink(linkInfo.get(linkKey(up, item)))).map((up) => {
						const le = linkInfo.get(linkKey(up, item));
						return {
							up,
							style: styleRank(le),
							crit: onLongest(up, item),
							x: anchorX(up),
							seq: up.seq
						};
					});
					if (!scored.length) {
						primaryUp.set(item, null);
						continue;
					}
					const bestStyle = Math.min(...scored.map((s) => s.style));
					const byStyle = scored.filter((s) => s.style === bestStyle);
					const bestCrit = Math.min(...byStyle.map((s) => s.crit));
					const pool = byStyle.filter((s) => s.crit === bestCrit);
					if (pool.length >= 4 && pool.length % 2 === 0) {
						const row = rankItems.get(r - 1) || [];
						balancedIn.set(item, pool.map((s) => s.up).sort((a, b) => row.indexOf(a) - row.indexOf(b)));
						primaryUp.set(item, null);
						continue;
					}
					const xs = pool.map((s) => s.x).sort((a, b) => a - b);
					const mid = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
					pool.sort((a, b) => Math.abs(a.x - mid) - Math.abs(b.x - mid) || a.seq - b.seq);
					primaryUp.set(item, pool[0].up);
				}
			}
			const orderIndex = /* @__PURE__ */ new Map();
			for (const r of ranksAsc) (rankItems.get(r) || []).forEach((item, index) => orderIndex.set(item, index));
			const pairs = [];
			const hasChild = /* @__PURE__ */ new Set();
			const siblingRank = /* @__PURE__ */ new Map();
			const balanced = /* @__PURE__ */ new Map();
			for (const r of ranksAsc) {
				if (r === 0) continue;
				const entries = (rankItems.get(r) || []).map((item) => {
					const up = primaryUp.get(item);
					const le = up ? linkInfo.get(linkKey(up, item)) : null;
					return {
						item,
						up: up && !isBackLink(le) ? up : null,
						style: styleRank(le),
						crit: up ? onLongest(up, item) : 1
					};
				});
				const siblings = /* @__PURE__ */ new Map();
				for (const entry of entries) {
					if (!entry.up) continue;
					if (!siblings.has(entry.up)) siblings.set(entry.up, []);
					siblings.get(entry.up).push(entry);
				}
				for (const [up, list] of siblings) {
					const crit = Math.min(...list.map((entry) => entry.crit));
					const style = Math.min(...list.filter((entry) => entry.crit === crit).map((entry) => entry.style));
					const equal = list.filter((entry) => entry.crit === crit && entry.style === style).sort((a, b) => orderIndex.get(a.item) - orderIndex.get(b.item));
					if (equal.length >= 4 && equal.length % 2 === 0) {
						balanced.set(up, equal.map((entry) => entry.item));
						continue;
					}
					const middle = (equal.length - 1) / 2;
					equal.forEach((entry, index) => siblingRank.set(entry.item, Math.abs(index - middle)));
				}
				entries.sort((a, b) => a.crit - b.crit || a.style - b.style || anchorX(a.up || a.item) - anchorX(b.up || b.item) || (siblingRank.get(a.item) ?? 0) - (siblingRank.get(b.item) ?? 0) || a.item.seq - b.item.seq);
				for (const entry of entries) {
					const { item, up } = entry;
					if (!up || hasChild.has(up) || balanced.has(up)) continue;
					const ui = orderIndex.get(up);
					const vi = orderIndex.get(item);
					let crossing = false;
					for (const [pu, pv] of pairs) {
						if (pv.rank !== item.rank) continue;
						if ((orderIndex.get(pu) - ui) * (orderIndex.get(pv) - vi) < 0) {
							crossing = true;
							break;
						}
					}
					if (crossing) continue;
					pairs.push([up, item]);
					hasChild.add(up);
				}
			}
			const alignUp = new Map(pairs.map(([up, item]) => [item, up]));
			const blockOf = /* @__PURE__ */ new Map();
			for (const r of ranksAsc) for (const item of rankItems.get(r) || []) {
				const up = alignUp.get(item);
				if (up && blockOf.has(up)) {
					const block = blockOf.get(up);
					block.items.push(item);
					blockOf.set(item, block);
				} else blockOf.set(item, {
					id: blockOf.size,
					items: [item]
				});
			}
			const crossRect = (item) => ({
				x: item.centerX + (item.offsetCross || 0) - (isLR ? item.th : item.tw) / 2,
				w: isLR ? item.th : item.tw
			});
			const corridorBlocked = (block) => {
				const xs = block.items.map(anchorX).sort((a, b) => a - b);
				const mid = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
				const ranks = block.items.map((item) => item.rank);
				const lo = Math.min(...ranks);
				const hi = Math.max(...ranks);
				for (const item of realItems) {
					if (item.rank <= lo || item.rank >= hi) continue;
					if (block.items.includes(item)) continue;
					const rect = crossRect(item);
					if (mid > rect.x - 8 && mid < rect.x + rect.w + 8) return true;
				}
				return false;
			};
			for (const block of [...new Set(blockOf.values())]) {
				if (block.items.length < 2 || !corridorBlocked(block)) continue;
				for (const item of block.items) blockOf.set(item, {
					id: blockOf.size,
					items: [item]
				});
			}
			for (const le of layoutEdges) {
				if (!le.chain || le.chain.length < 3) continue;
				let run = [];
				const flush = () => {
					if (run.length > 1) {
						const first = blockOf.get(run[0]);
						for (const item of run.slice(1)) {
							const block = blockOf.get(item);
							if (!block || block === first) continue;
							for (const member of block.items) {
								blockOf.set(member, first);
								first.items.push(member);
							}
							block.items = [];
						}
					}
					run = [];
				};
				for (const item of le.chain.slice(1, -1)) {
					if (item.kind !== "dummy") {
						flush();
						continue;
					}
					if (run.length && item.rank !== run[run.length - 1].rank + 1) flush();
					run.push(item);
				}
				flush();
			}
			const blocks = [...new Set(blockOf.values())];
			const blockIndex = new Map(blocks.map((block, index) => [block, index]));
			const constraintMap = /* @__PURE__ */ new Map();
			for (const group of segmentGroups) {
				const order = [];
				for (const item of group.items) {
					const block = blockOf.get(item);
					if (!block) continue;
					if (order.length && order[order.length - 1].block === block) continue;
					order.push({
						block,
						item
					});
				}
				for (let i = 1; i < order.length; i += 1) {
					const a = order[i - 1];
					const b = order[i];
					const gap = hgap(a.item, b.item);
					const sep = a.item.bw / 2 - a.item.offsetCross + gap + b.item.bw / 2 + b.item.offsetCross;
					const key = `${blockIndex.get(a.block)}>${blockIndex.get(b.block)}`;
					if (!constraintMap.has(key)) constraintMap.set(key, {
						a: a.block,
						b: b.block,
						sep: -Infinity,
						solid: -Infinity
					});
					const constraint = constraintMap.get(key);
					constraint.sep = Math.max(constraint.sep, sep);
					if (a.item.kind !== "dummy" && b.item.kind !== "dummy") constraint.solid = Math.max(constraint.solid, sep - gap);
				}
			}
			const constraints = [...constraintMap.values()];
			const spanOf = (block) => {
				let min = -Infinity;
				let max = Infinity;
				const xs = [];
				for (const item of block.items) {
					const owned = item.cluster && item.cluster !== root;
					const bounded = item.loopPlans?.length || retry?.foreign && item.kind === "real";
					if (owned || bounded && item.frameOnLeft) min = Math.max(min, item.slotLeft + item.bw / 2 + item.offsetCross);
					if (owned || bounded && item.frameOnRight) max = Math.min(max, item.slotRight - item.bw / 2 + item.offsetCross);
					xs.push(anchorX(item));
				}
				if (min > max + .01) return null;
				xs.sort((a, b) => a - b);
				const mid = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
				return {
					min,
					max,
					mid
				};
			};
			const spans = /* @__PURE__ */ new Map();
			for (const block of blocks) {
				const s = spanOf(block);
				if (!s) {
					for (const item of block.items) blockOf.delete(item);
					continue;
				}
				spans.set(block, s);
			}
			const pos = /* @__PURE__ */ new Map();
			for (const [block, s] of spans) pos.set(block, Math.max(s.min, Math.min(s.max, s.mid)));
			const alive = constraints.filter((c) => spans.has(c.a) && spans.has(c.b) && c.a !== c.b);
			const move = (block, value) => {
				const s = spans.get(block);
				if (!s) return;
				pos.set(block, Math.max(s.min, Math.min(s.max, value)));
			};
			const nexts = new Map(blocks.map((block) => [block, []]));
			const indeg = new Map(blocks.map((block) => [block, 0]));
			for (const c of alive) {
				nexts.get(c.a).push(c);
				indeg.set(c.b, indeg.get(c.b) + 1);
			}
			const queue = blocks.filter((block) => spans.has(block) && indeg.get(block) === 0);
			queue.sort((a, b) => pos.get(a) - pos.get(b));
			const order = [];
			while (queue.length) {
				const block = queue.shift();
				order.push(block);
				for (const c of nexts.get(block)) {
					indeg.set(c.b, indeg.get(c.b) - 1);
					if (indeg.get(c.b) === 0) queue.push(c.b);
				}
			}
			if (order.length < blocks.length) {
				const rest = blocks.filter((block) => !order.includes(block));
				rest.sort((a, b) => pos.get(a) - pos.get(b));
				order.push(...rest);
			}
			for (const block of order) {
				let want = pos.get(block);
				for (const c of alive) if (c.b === block) want = Math.max(want, pos.get(c.a) + c.sep);
				move(block, want);
			}
			if (alive.some((c) => pos.get(c.a) + c.solid > pos.get(c.b) + .01)) {
				for (const block of order.reverse()) for (const c of alive) if (c.b === block && pos.get(c.a) + c.sep > pos.get(block) + .01) move(c.a, pos.get(block) - c.sep);
			}
			for (const [block, s] of spans) {
				const x = Math.max(s.min, Math.min(s.max, pos.get(block)));
				for (const item of block.items) item.centerX = x - (item.offsetCross || 0);
			}
			for (const r of ranksAsc) for (const parent of rankItems.get(r) || []) {
				const children = balanced.get(parent) || balancedIn.get(parent);
				const block = children && blockOf.get(parent);
				if (!block || !spans.has(block)) continue;
				const half = children.length / 2;
				const target = (anchorX(children[half - 1]) + anchorX(children[half])) / 2;
				const s = spans.get(block);
				let min = s.min;
				let max = s.max;
				for (const item of block.items) {
					const { group, index } = segmentEntry.get(item) || {};
					if (!group) continue;
					const prev = group.items.slice(0, index).reverse().find((other) => !block.items.includes(other));
					const next = group.items.slice(index + 1).find((other) => !block.items.includes(other));
					const offset = item.offsetCross || 0;
					if (prev) min = Math.max(min, prev.centerX + prev.bw / 2 + hgap(prev, item) + item.bw / 2 + offset);
					if (next) max = Math.min(max, next.centerX - next.bw / 2 - hgap(item, next) - item.bw / 2 + offset);
				}
				if (min > max + .01) continue;
				const x = Math.max(min, Math.min(max, target));
				for (const item of block.items) item.centerX = x - (item.offsetCross || 0);
			}
		}
		if ([...rankItems.values()].some((items) => {
			const reals = items.filter((item) => item.kind === "real").map((item) => ({
				x: item.centerX,
				w: item.bw
			})).sort((a, b) => a.x - b.x);
			return reals.some((item, index) => index > 0 && item.x - reals[index - 1].x < (item.w + reals[index - 1].w) / 2 + 2);
		})) for (const [item, x] of beforeAlign) item.centerX = x;
	}
	const ortho = model.type === "er" ? null : (() => {
		const clampTo = (value, min, max) => Math.max(min, Math.min(max, value));
		const R_CORNER = 6;
		const HOP_R = 5;
		const PORT_GAP = 16;
		const SIDE_STUB = 10;
		const MIN_STUB = 4;
		const KAPPA = .5522847498;
		const isFlowSide = (side) => side === "top" || side === "bottom";
		const tbRectOf = (item) => {
			if (item.kind === "real") {
				const cross = isLR ? item.th : item.tw;
				const flow = isLR ? item.tw : item.th;
				return {
					x: item.centerX + (item.offsetCross || 0) - cross / 2,
					y: item.cy - flow / 2,
					w: cross,
					h: flow
				};
			}
			return {
				x: item.centerX - item.bw / 2,
				y: item.cy - item.bh / 2,
				w: item.bw,
				h: item.bh
			};
		};
		const shapeOf = (item) => {
			const node = item.node || {};
			if (node.kind === "choice") return "diamond";
			if (node.kind === "note") return "flow:note";
			if (node.kind === "start" || node.kind === "end") return "circle";
			const flowShape = model.type === "flowchart" && flowOutlineName(node.shape);
			return flowShape ? `flow:${flowShape}` : node.shape || "rect";
		};
		const isDiamondNode = (item) => Boolean(item) && [
			"diamond",
			"flow:diam",
			"flow:choice"
		].includes(shapeOf(item));
		const outlines = /* @__PURE__ */ new Map();
		const routedOutline = (shape, w, h) => {
			const key = `${shape}:${w}:${h}`;
			if (!outlines.has(key)) {
				const outline = shapeOutline(shape, isLR ? h : w, isLR ? w : h, direction);
				outlines.set(key, outline.map(([x, y]) => {
					if (direction === "BT") return [x, h - y];
					if (direction === "LR") return [y, x];
					if (direction === "RL") return [y, h - x];
					return [x, y];
				}));
			}
			return outlines.get(key);
		};
		/** 端口落在边框上；上下边的 cross 是绝对 x，左右边的 cross 是相对 cy 的偏移。 */
		const borderPort = (rect, shape, side, cross) => {
			if (shape.startsWith("flow:")) {
				const offset = isFlowSide(side) ? cross - rect.x : cross + rect.h / 2;
				const port = outlinePort(routedOutline(shape.slice(5), rect.w, rect.h), side, offset);
				return {
					x: rect.x + port.x,
					y: rect.y + port.y
				};
			}
			const cx = rect.x + rect.w / 2;
			const cy = rect.y + rect.h / 2;
			const hw = rect.w / 2;
			const hh = rect.h / 2;
			if (isFlowSide(side)) {
				const x = clampTo(cross, cx - hw * .96, cx + hw * .96);
				let y = side === "top" ? rect.y : rect.y + rect.h;
				if (shape === "diamond") {
					const dx = Math.min(hw * .96, Math.abs(x - cx));
					y = cy + (side === "top" ? -1 : 1) * hh * (1 - dx / hw);
				} else if (shape === "circle") {
					const dx = Math.min(hw * .96, Math.abs(x - cx));
					y = cy + (side === "top" ? -1 : 1) * hh * Math.sqrt(Math.max(0, 1 - (dx / hw) ** 2));
				} else if (shape === "hexagon") {
					const flat = hw - Math.min(16, hw * .35);
					const dx = Math.abs(x - cx);
					if (dx > flat) {
						const t = Math.min(1, (dx - flat) / Math.max(1, hw - flat));
						y = cy + (side === "top" ? -1 : 1) * hh * t;
					}
				}
				return {
					x,
					y
				};
			}
			const dy = clampTo(cross, -hh * .96, hh * .96);
			let x = side === "left" ? rect.x : rect.x + rect.w;
			if (shape === "diamond") {
				const d = Math.min(hh * .82, Math.abs(dy));
				x = cx + (side === "left" ? -1 : 1) * hw * (1 - d / hh);
			} else if (shape === "circle") {
				const d = Math.min(hh * .84, Math.abs(dy));
				x = cx + (side === "left" ? -1 : 1) * hw * Math.sqrt(Math.max(0, 1 - (d / hh) ** 2));
			} else if (shape === "hexagon") {
				const cut = Math.min(16, hh * .35);
				const t = Math.abs(dy) / Math.max(1, hh);
				x = side === "left" ? rect.x + cut * t : rect.x + rect.w - cut * t;
			}
			return {
				x,
				y: cy + dy
			};
		};
		/** 侧向端口在 TB 里的 x：只依赖形状与相对偏移，不依赖所在层的 y。 */
		const sidePortX = (rect, shape, side, cross) => borderPort({
			x: rect.x,
			y: -rect.h / 2,
			w: rect.w,
			h: rect.h
		}, shape, side, cross).x;
		const frameRectOf = (cluster) => cluster.rect || (cluster.left != null ? {
			x: cluster.left,
			y: 0,
			w: cluster.width || 1,
			h: 1
		} : null);
		const endRect = (end) => end.isFrame ? frameRectOf(end.cluster) : tbRectOf(end.item);
		const endCenterX = (end) => {
			const rect = endRect(end);
			return rect.x + rect.w / 2;
		};
		const routes = [];
		for (const le of layoutEdges) {
			if (!le.chain || !le.chain.length) continue;
			const chain = le.chain;
			const lowItem = chain[0];
			const highItem = chain[chain.length - 1];
			const lowIsFrame = le.reversed ? le.toFrame : le.fromFrame;
			const highIsFrame = le.reversed ? le.fromFrame : le.toFrame;
			const lowId = le.reversed ? le.edge.to : le.edge.from;
			const highId = le.reversed ? le.edge.from : le.edge.to;
			const lowRange = lowIsFrame ? frameRankRanges.get(lowId) : null;
			const highRange = highIsFrame ? frameRankRanges.get(highId) : null;
			if (lowIsFrame && !lowRange) continue;
			if (highIsFrame && !highRange) continue;
			const makeEnd = (isFrame, id, item, range) => {
				const cluster = isFrame ? clusters.get(id) : null;
				if (isFrame && !frameRectOf(cluster)) return null;
				return {
					isFrame,
					id,
					item,
					cluster,
					shape: isFrame ? "rect" : shapeOf(item),
					rankTop: isFrame ? range.top : item.rank,
					rankBottom: isFrame ? range.bottom : item.rank
				};
			};
			const lowEnd = makeEnd(lowIsFrame, lowId, lowItem, lowRange);
			const highEnd = makeEnd(highIsFrame, highId, highItem, highRange);
			if (!lowEnd || !highEnd) continue;
			lowEnd.down = true;
			highEnd.down = false;
			const insideRange = (rank, range) => rank >= range.top && rank <= range.bottom;
			const insideForeignFrame = (mid) => {
				for (const cluster of clusters.values()) {
					const range = frameRankRanges.get(cluster.id);
					if (!range) continue;
					if (isDescendantOf(le.owner, cluster)) continue;
					if (!insideRange(mid.rank, range)) continue;
					return true;
				}
				return false;
			};
			const route = {
				le,
				lowEnd,
				highEnd,
				mids: chain.slice(1, -1).filter((item) => {
					if (lowIsFrame && insideRange(item.rank, lowRange)) return false;
					if (highIsFrame && insideRange(item.rank, highRange)) return false;
					if (insideForeignFrame(item)) return false;
					return true;
				}),
				kind: le.reversed ? "back" : "forward",
				srcEnd: le.reversed ? highEnd : lowEnd,
				tgtEnd: le.reversed ? lowEnd : highEnd,
				stops: [],
				lanes: [],
				tracks: [],
				seq: le.edge.seq
			};
			routes.push(route);
		}
		const outRoutes = /* @__PURE__ */ new Map();
		const inRoutes = /* @__PURE__ */ new Map();
		const pushMap = (map, key, value) => {
			if (!map.has(key)) map.set(key, []);
			map.get(key).push(value);
		};
		for (const route of routes) {
			if (route.kind !== "forward") continue;
			if (!route.srcEnd.isFrame) pushMap(outRoutes, route.srcEnd.item, route);
			if (!route.tgtEnd.isFrame) pushMap(inRoutes, route.tgtEnd.item, route);
		}
		const spansRealRank = (route) => route.tgtEnd.rankTop - route.srcEnd.rankBottom > 2 || route.mids.some((item) => item.rank % 2 === 0);
		const isParallel = (route) => routes.some((other) => other !== route && other.lowEnd.id === route.lowEnd.id && other.highEnd.id === route.highEnd.id);
		const plainMids = (route) => spansRealRank(route) || isParallel(route) ? route.mids.filter((item) => item.kind !== "label") : [];
		const adjacentX = (route, role) => {
			const mids = plainMids(route);
			if (role === "src") {
				const mid = mids[0];
				return mid ? mid.centerX : endCenterX(route.tgtEnd);
			}
			const mid = mids[mids.length - 1];
			return mid ? mid.centerX : endCenterX(route.srcEnd);
		};
		if (movedForks) {
			const bounds = realItems.map(tbRectOf);
			let minX = Math.min(...bounds.map((r) => r.x));
			let maxX = Math.max(...bounds.map((r) => r.x + r.w));
			let budgetLeft = isLR ? 12 : movedForks.margin;
			const canShiftNode = (nodeItem, sign, delta) => {
				const interval = freeInterval(nodeItem);
				const next = nodeItem.centerX + sign * delta;
				if (sign < 0 ? next >= interval.min - .01 : next <= interval.max + .01) return true;
				const row = rankItems.get(nodeItem.rank);
				return !clusters.size && nodeItem === (sign < 0 ? row[0] : row.at(-1));
			};
			for (const [item, pair] of outRoutes) {
				if (!isDiamondNode(item) || pair.length !== 2 || item.cluster !== root) continue;
				const rect = tbRectOf(item), center = rect.x + rect.w / 2;
				const [left, right] = pair.slice().sort((a, b) => endCenterX(a.tgtEnd) - endCenterX(b.tgtEnd));
				if (endCenterX(left.tgtEnd) >= center || endCenterX(right.tgtEnd) <= center) continue;
				for (const route of pair) {
					const { tgtEnd: end } = route, child = end.item;
					if (end.isFrame || child.cluster !== root || isDiamondNode(child) || child.node.block || spansRealRank(route) || inRoutes.get(child)?.length !== 1 || child.selfLoops.length) continue;
					const sign = route === left ? -1 : 1;
					const tip = center + sign * rect.w / 2;
					const x = endCenterX(end), width = endRect(end).w;
					const desired = tip + sign * MIN_STUB;
					const lo = minX - budgetLeft, hi = maxX + budgetLeft;
					const shift = sign * (clampTo(desired, lo + width / 2, hi - width / 2) - x);
					if (sign * (desired - x) - shift > .3 * width) continue;
					const insideSpan = x > rect.x + 16 && x < rect.x + rect.w - 16;
					if (shift > .01) {
						if (shift > width / 2 + 12) continue;
						if (!canShiftNode(child, sign, shift)) continue;
						const chain = [child];
						let cur = child;
						while (true) {
							const outs = outRoutes.get(cur);
							if (!outs || outs.length !== 1 || spansRealRank(outs[0])) break;
							const nxt = outs[0].tgtEnd;
							if (nxt.isFrame || nxt.item.cluster !== root || isDiamondNode(nxt.item) || nxt.item.node.block || inRoutes.get(nxt.item)?.length !== 1 || nxt.item.selfLoops.length) break;
							if (Math.abs(nxt.item.centerX - cur.centerX) > 1) break;
							if (!canShiftNode(nxt.item, sign, shift)) break;
							chain.push(nxt.item);
							cur = nxt.item;
						}
						let apply = chain.slice();
						let nextMin = minX, nextMax = maxX, grow = Infinity;
						while (apply.length) {
							nextMin = minX;
							nextMax = maxX;
							for (const u of apply) {
								const uw = tbRectOf(u).w, ux = u.centerX + sign * shift;
								nextMin = Math.min(nextMin, ux - uw / 2);
								nextMax = Math.max(nextMax, ux + uw / 2);
							}
							grow = minX - nextMin + (nextMax - maxX);
							if (grow <= budgetLeft + .01) break;
							apply.pop();
						}
						if (!apply.length) continue;
						for (const u of apply) u.centerX += sign * shift;
						minX = nextMin;
						maxX = nextMax;
						budgetLeft = Math.max(0, budgetLeft - grow);
						movedForks.moved.add(apply.at(-1).id);
						route.forkPort = desired;
						movedForks.forkTargets.add(end.id);
						movedForks.changed = true;
					} else if (insideSpan) {
						route.forkPort = desired;
						movedForks.forkTargets.add(end.id);
						movedForks.changed = true;
					}
				}
			}
		}
		const frameSideOf = (frameEnd, otherEnd) => {
			if (otherEnd.rankBottom < frameEnd.rankTop) return "top";
			if (otherEnd.rankTop > frameEnd.rankBottom) return "bottom";
			return endCenterX(otherEnd) < endCenterX(frameEnd) ? "left" : "right";
		};
		const frameCross = (frameEnd, side, adjacent) => {
			if (!isFlowSide(side)) return 0;
			const rect = endRect(frameEnd);
			return clampTo(adjacent, rect.x + 12, rect.x + rect.w - 12);
		};
		for (const route of routes) {
			const src = route.srcEnd;
			const tgt = route.tgtEnd;
			if (route.kind === "back") {
				const sideCost = (side) => {
					const sign = side === "right" ? 1 : -1;
					let score = 0;
					for (const end of [src, tgt]) {
						const gap = end === src ? end.rankTop - .5 : end.rankBottom + .5;
						const cx = endCenterX(end);
						for (const other of routes) {
							if (other.kind !== "forward" || other.srcEnd.rankBottom >= gap || other.tgtEnd.rankTop <= gap) continue;
							const stops = [
								{
									rank: other.srcEnd.rankBottom,
									x: endCenterX(other.srcEnd)
								},
								...plainMids(other).map((mid) => ({
									rank: mid.rank,
									x: mid.centerX
								})),
								{
									rank: other.tgtEnd.rankTop,
									x: endCenterX(other.tgtEnd)
								}
							];
							for (let i = 1; i < stops.length; i += 1) {
								if (stops[i - 1].rank >= gap || stops[i].rank <= gap) continue;
								if (Math.max(sign * (stops[i - 1].x - cx), sign * (stops[i].x - cx)) > 8) score += 1;
							}
						}
						if (side === "right" && end.item?.selfLoops?.length) score += 2;
					}
					return score;
				};
				const side = sideCost("left") < sideCost("right") ? "left" : "right";
				src.side = side;
				tgt.side = side;
				src.pref = 0;
				tgt.pref = 0;
				route.backSide = side;
				continue;
			}
			if (src.isFrame) {
				src.side = frameSideOf(src, tgt);
				src.pref = frameCross(src, src.side, adjacentX(route, "src"));
			} else if (isDiamondNode(src.item)) {
				const rect = endRect(src);
				const lane = endCenterX(tgt);
				if (route.forkPort == null && lane > rect.x + 16 && lane < rect.x + rect.w - 16) {
					src.side = "bottom";
					src.hardCross = rect.x + rect.w / 2;
					src.pref = adjacentX(route, "src");
				} else {
					src.side = lane < rect.x + rect.w / 2 ? "left" : "right";
					src.hardCross = 0;
					src.pref = 0;
				}
			} else {
				src.side = "bottom";
				src.pref = adjacentX(route, "src");
			}
			if (tgt.isFrame) {
				tgt.side = frameSideOf(tgt, src);
				tgt.pref = frameCross(tgt, tgt.side, adjacentX(route, "tgt"));
			} else if (isDiamondNode(tgt.item)) {
				const rect = endRect(tgt);
				const lane = endCenterX(src);
				const cx = rect.x + rect.w / 2;
				const srcRect = src.isFrame ? null : endRect(src);
				if (!!srcRect && isDiamondNode(src.item) && (src.side === "right" && cx >= srcRect.x + srcRect.w + MIN_STUB || src.side === "left" && cx <= srcRect.x - MIN_STUB) || lane > rect.x + 16 && lane < rect.x + rect.w - 16) {
					tgt.side = "top";
					tgt.hardCross = cx;
					tgt.pref = adjacentX(route, "tgt");
				} else {
					tgt.side = lane < rect.x + rect.w / 2 ? "left" : "right";
					tgt.hardCross = 0;
					tgt.pref = 0;
				}
			} else {
				tgt.side = "top";
				tgt.pref = adjacentX(route, "tgt");
			}
		}
		const stubLane = (end) => sidePortX(endRect(end), end.shape, end.side, 0) + (end.side === "left" ? -10 : SIDE_STUB);
		for (const route of routes) {
			if (route.kind !== "forward" || plainMids(route).length) continue;
			if (!isFlowSide(route.srcEnd.side) && route.tgtEnd.side === "top" && route.tgtEnd.hardCross == null) {
				route.tgtEnd.pref = route.forkPort ?? stubLane(route.srcEnd);
				route.tgtEnd.outward = route.srcEnd.side === "left" ? -1 : 1;
			}
			if (!isFlowSide(route.tgtEnd.side) && route.srcEnd.side === "bottom") route.srcEnd.pref = stubLane(route.tgtEnd);
		}
		for (const [item, list] of inRoutes) {
			const rect = tbRectOf(item);
			const top = list.filter((route) => route.tgtEnd.side === "top");
			const capacity = Math.max(1, Math.floor((rect.w - 4) / PORT_GAP) + 1);
			if (top.length <= capacity) continue;
			const cx = rect.x + rect.w / 2;
			top.sort((a, b) => Math.abs(adjacentX(a, "tgt") - cx) - Math.abs(adjacentX(b, "tgt") - cx) || a.seq - b.seq);
			top.slice(capacity).forEach((route) => {
				route.tgtEnd.side = adjacentX(route, "tgt") < cx ? "left" : "right";
				route.tgtEnd.hardCross = 0;
				route.tgtEnd.pref = 0;
			});
		}
		const BOX_FLANK_SHAPES = /* @__PURE__ */ new Set([
			"rect",
			"rounded",
			"stadium",
			"fr-rect",
			"cyl",
			"lin-cyl",
			"h-cyl",
			"div-rect",
			"win-pane",
			"lin-rect",
			"st-rect",
			"tag-rect",
			"doc",
			"docs",
			"lin-doc",
			"tag-doc",
			"notch-rect",
			"notch-pent",
			"browser",
			"console",
			"datastore",
			"folder",
			"note",
			"state"
		]);
		if (model.type === "flowchart" && model.variant !== "agentflow") {
			const backSidesByItem = /* @__PURE__ */ new Map();
			const markBack = (item, side) => {
				if (!item) return;
				if (!backSidesByItem.has(item)) backSidesByItem.set(item, /* @__PURE__ */ new Set());
				backSidesByItem.get(item).add(side);
			};
			for (const route of routes) {
				if (route.kind !== "back") continue;
				if (!route.srcEnd.isFrame) markBack(route.srcEnd.item, route.backSide);
				if (!route.tgtEnd.isFrame) markBack(route.tgtEnd.item, route.backSide);
			}
			const claimedSpans = /* @__PURE__ */ new Map();
			for (const [item, list] of outRoutes) {
				if (list.length < 2 || item.node?.block || isDiamondNode(item)) continue;
				if (item.node?.kind && item.node.kind !== "node" && !item.node.shape) continue;
				const flowShape = item.node?.shape ? flowOutlineName(item.node.shape) : "rect";
				if (!flowShape || !BOX_FLANK_SHAPES.has(flowShape) || shapeGlyphBox(flowShape, 1, 1, direction)) continue;
				const rect = tbRectOf(item);
				const busyBack = backSidesByItem.get(item);
				const incoming = inRoutes.get(item) || [];
				const spans = claimedSpans.get(item.rank) || [];
				for (const side of ["left", "right"]) {
					const sign = side === "left" ? -1 : 1;
					if (side === "right" && item.selfLoops?.length) continue;
					if (busyBack?.has(side)) continue;
					if (incoming.some((r) => r.tgtEnd.side === side)) continue;
					const flankX = side === "left" ? rect.x : rect.x + rect.w;
					const eligible = list.filter((route) => {
						if (route.srcEnd.isFrame || route.tgtEnd.isFrame || route.srcEnd.side !== "bottom" || route.tgtEnd.side !== "top" || spansRealRank(route) || route.srcEnd.item.cluster !== route.tgtEnd.item.cluster || inRoutes.get(route.tgtEnd.item)?.length !== 1) return false;
						if (isLR && route.tgtEnd.item.node?.label && shapeGlyphBox(flowOutlineName(route.tgtEnd.item.node?.shape), 1, 1, direction)) return false;
						const tgtRect = tbRectOf(route.tgtEnd.item);
						if (Math.max(rect.x + .2 * rect.w, tgtRect.x + .2 * tgtRect.w) <= Math.min(rect.x + .8 * rect.w, tgtRect.x + .8 * tgtRect.w)) return false;
						return sign * (tgtRect.x + tgtRect.w / 2 - flankX) >= 8;
					});
					if (!eligible.length) continue;
					eligible.sort((a, b) => sign * (endCenterX(b.tgtEnd) - endCenterX(a.tgtEnd)) || a.seq - b.seq);
					const route = eligible[0];
					const tgtX = endCenterX(route.tgtEnd);
					if (list.some((other) => other !== route && sign * (adjacentX(other, "src") - tgtX) >= -4)) continue;
					const lo = Math.min(flankX, tgtX), hi = Math.max(flankX, tgtX);
					const blockedItem = allItems.some((other) => {
						if (other === item || other.rank !== item.rank) return false;
						const r = tbRectOf(other);
						return r.x < hi + 8 && r.x + r.w > lo - 8;
					});
					const blockedFrame = [...clusters.values()].some((cluster) => {
						if (isDescendantOf(item.cluster, cluster)) return false;
						const range = frameRankRanges.get(cluster.id);
						if (!range || range.top > item.rank || range.bottom < item.rank) return false;
						const fr = frameRectOf(cluster);
						return fr && fr.x < hi + 8 && fr.x + fr.w > lo - 8;
					});
					if (blockedItem || blockedFrame) continue;
					if (spans.some((s) => s.lo < hi + 8 && s.hi > lo - 8)) continue;
					route.srcEnd.side = side;
					route.srcEnd.hardCross = 0;
					route.srcEnd.pref = 0;
					route.tgtEnd.pref = tgtX;
					route.lateralElbow = true;
					spans.push({
						lo,
						hi
					});
				}
				if (spans.length) claimedSpans.set(item.rank, spans);
			}
		}
		/** 端口优先级：数字越小越该保住自己的车道。 */
		const portPriority = (route, end) => {
			if (end && end.hardCross != null) return 0;
			if (end && end.isFrame) return 1;
			if (route.kind === "back") return 6;
			const style = route.le.edge.style || "solid";
			const chain = Boolean(route.mids && route.mids.length);
			if (style === "solid" || style === "bold") return chain ? 2 : 3;
			return chain ? 4 : 5;
		};
		const requests = [];
		for (const route of routes) for (const end of [route.srcEnd, route.tgtEnd]) requests.push({
			route,
			end,
			side: end.side,
			isFrame: end.isFrame,
			rect: endRect(end),
			id: end.id,
			seq: route.seq,
			prio: portPriority(route, end)
		});
		const loops = [];
		for (const item of realItems) for (const plan of item.loopPlans) {
			const { edge, halfSpan } = plan;
			const loop = {
				item,
				...plan
			};
			const rect = tbRectOf(item);
			const shape = shapeOf(item);
			loop.upper = {
				loop,
				side: "right",
				isFrame: false,
				rect,
				shape,
				id: item.id,
				want: -halfSpan,
				seq: edge.seq,
				order: 0
			};
			loop.lower = {
				loop,
				side: "right",
				isFrame: false,
				rect,
				shape,
				id: item.id,
				want: halfSpan,
				seq: edge.seq,
				order: 1
			};
			requests.push(loop.upper, loop.lower);
			loops.push(loop);
		}
		const groups = /* @__PURE__ */ new Map();
		for (const request of requests) {
			const key = `${request.isFrame ? "F" : "N"}${request.id}|${request.side}`;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(request);
		}
		const endSlots = /* @__PURE__ */ new Map();
		const placeSide = (list) => {
			const side = list[0].side;
			const rect = list[0].rect;
			const flowSide = isFlowSide(side);
			const shapeTag = list[0].end?.shape || list[0].shape || "";
			const flowShape = shapeTag.startsWith("flow:") ? shapeTag.slice(5) : null;
			const glyphBox = !list[0].isFrame && flowShape ? shapeGlyphBox(flowShape, isLR ? rect.h : rect.w, isLR ? rect.w : rect.h, direction) : null;
			const len = glyphBox ? flowSide ? isLR ? glyphBox.h : glyphBox.w : isLR ? glyphBox.w : glyphBox.h : flowSide ? rect.w : rect.h;
			const margin = list[0].isFrame ? 12 : 0;
			const ownerItem = !list[0].isFrame ? list[0].end?.item || list[0].loop?.item : null;
			const diamond = isDiamondNode(ownerItem);
			const hasMarkOn = (req) => {
				if (req.loop) {
					const edge = req.loop.edge;
					return req.order === 0 ? (edge.startMark ?? (edge.startArrow ? "point" : "none")) !== "none" : (edge.endMark ?? (edge.endArrow === false ? "none" : "point")) !== "none";
				}
				if (!req.route || !req.end) return false;
				const edge = req.route.le.edge;
				if (req.end === req.route.tgtEnd) return (edge.endMark ?? (edge.endArrow === false ? "none" : "point")) !== "none";
				if (req.end === req.route.srcEnd) return (edge.startMark ?? (edge.startArrow ? "point" : "none")) !== "none";
				return false;
			};
			let half = Math.max(0, Math.min((flowSide ? .3 : SIDE_PORT_FRACTION) * len, len / 2 - margin));
			if (!diamond && !list[0].isFrame && list.length > 1) {
				const wantStep = list.filter(hasMarkOn).length >= 2 ? 9 : 4.5;
				if (2 * half / (list.length - 1) < wantStep) {
					const edgePad = glyphBox ? Math.min(4, Math.max(1, len * .08)) : 4;
					half = Math.max(half, Math.max(0, len / 2 - edgePad));
				}
			}
			const center = flowSide ? rect.x + rect.w / 2 : 0;
			let min = center - half;
			let max = center + half;
			if (retry?.splitFace && flowSide && glyphBox && ownerItem?.loopPlans.length) max = center - half * .1;
			if (diamond) {
				const keyOf = (s) => `N${list[0].id}|${s}`;
				if (flowSide) {
					const leftSpread = (groups.get(keyOf("left"))?.length || 0) > 1;
					const rightSpread = (groups.get(keyOf("right"))?.length || 0) > 1;
					if (leftSpread) min = Math.max(min, center - .2 * len);
					if (rightSpread) max = Math.min(max, center + .2 * len);
				} else {
					const topSpread = (groups.get(keyOf("top"))?.length || 0) > 1;
					const botSpread = (groups.get(keyOf("bottom"))?.length || 0) > 1;
					if (topSpread) min = Math.max(min, -.2 * len);
					if (botSpread) max = Math.min(max, .2 * len);
				}
			}
			const spanMid = (min + max) / 2;
			const spanHalf = Math.max(0, (max - min) / 2);
			const n = list.length;
			const nestedLoops = side === "right" && ownerItem?.loopPlans.length > 1;
			const gap = n > 1 ? Math.min(nestedLoops ? 12 : PORT_GAP, (max - min) / (n - 1)) : PORT_GAP;
			const items = list.map((request) => ({
				request,
				fixed: request.end && request.end.hardCross != null ? request.end.hardCross : null,
				want: request.end ? request.end.hardCross != null ? request.end.hardCross : request.end.pref == null ? center : request.end.pref : request.want,
				pos: null,
				pinned: false
			}));
			if (n > 1) {
				const fixedGroups = /* @__PURE__ */ new Map();
				for (const item of items) {
					if (item.fixed == null) continue;
					const key = Math.round(item.fixed * 2) / 2;
					fixedGroups.set(key, (fixedGroups.get(key) || []).concat(item));
				}
				for (const group of fixedGroups.values()) {
					if (group.length < 2) continue;
					for (const item of group) {
						item.fixed = null;
						item.want = item.request.end ? item.request.end.pref == null ? center : item.request.end.pref : item.request.want;
					}
				}
			}
			const fit = (value) => clampTo(value, min, max);
			const clearOf = (value, self) => items.every((item) => item === self || item.pos == null || Math.abs(item.pos - value) >= gap - .01);
			const heading = (item) => !flowSide && item.request.end ? item.request.end.down ? 1 : -1 : 0;
			const towardHeading = (item) => (a, b) => heading(item) ? (b - a) * heading(item) : a - b;
			for (const item of items) {
				if (item.fixed == null) continue;
				item.pos = fit(item.fixed);
				item.pinned = true;
			}
			const ranked = items.filter((item) => item.fixed == null).sort((a, b) => (a.request.prio ?? 3) - (b.request.prio ?? 3) || a.want - b.want || a.request.seq - b.request.seq || (a.request.order ?? 0) - (b.request.order ?? 0));
			for (const item of ranked) {
				if (item.want < min - .01 || item.want > max + .01) continue;
				if (!clearOf(item.want, item)) continue;
				item.pos = item.want;
				item.pinned = true;
			}
			let crowded = false;
			for (const item of ranked) {
				if (item.pos != null) continue;
				const slots = [
					fit(item.want),
					min,
					max
				];
				for (const other of items) {
					if (other.pos == null) continue;
					slots.push(fit(other.pos - gap), fit(other.pos + gap));
				}
				let open = slots.filter((value) => clearOf(value, item));
				const dir = item.request.end && item.request.end.outward;
				if (dir) {
					const vertex = item.want - dir * SIDE_STUB;
					const crosses = (value) => items.some((other) => other !== item && other.pos != null && (other.pos - item.want) * dir > .01 && (value - other.pos) * dir > .01);
					const ahead = open.filter((value) => (value - item.want) * dir >= -.01);
					const clean = ahead.filter((value) => !crosses(value));
					const behind = open.filter((value) => (value - item.want) * dir < -.01 && (value - vertex) * dir >= 3.99);
					if (clean.length) open = clean;
					else if (behind.length) open = behind;
					else if (ahead.length) open = ahead;
				}
				if (!open.length) {
					crowded = true;
					break;
				}
				open.sort((a, b) => Math.abs(a - item.want) - Math.abs(b - item.want) || towardHeading(item)(a, b));
				item.pos = open[0];
			}
			if (crowded) {
				const order = items.slice().sort((a, b) => a.want - b.want || heading(a) - heading(b) || a.request.seq - b.request.seq);
				const packedHalf = Math.min(spanHalf, PORT_GAP * (n - 1) / 2);
				order.forEach((item, index) => {
					item.pos = n === 1 ? fit(center) : fit(spanMid - packedHalf + 2 * packedHalf * index / (n - 1));
				});
			}
			for (const item of items) if (item.pos == null) item.pos = fit(item.want);
			const clashes = /* @__PURE__ */ new Map();
			for (const item of items) {
				const key = Math.round(item.pos);
				clashes.set(key, (clashes.get(key) || []).concat(item));
			}
			for (const group of clashes.values()) {
				if (group.length < 2) continue;
				const step = Math.min(PORT_GAP, (max - min) / Math.max(1, group.length - 1));
				const start = clampTo(spanMid - step * (group.length - 1) / 2, min, max - step * (group.length - 1));
				group.slice().sort((a, b) => a.want - b.want || heading(a) - heading(b) || a.request.seq - b.request.seq).forEach((item, order) => {
					item.pos = fit(start + order * step);
				});
			}
			if (!flowSide && n > 1) {
				const directed = items.filter((item) => item.fixed == null && heading(item) !== 0);
				if (directed.length >= 2 && directed.some((a) => directed.some((b) => heading(a) < heading(b) && a.pos > b.pos + .01))) {
					const slots = directed.map((item) => item.pos).sort((a, b) => a - b);
					directed.slice().sort((a, b) => heading(a) - heading(b) || a.want - b.want || a.request.seq - b.request.seq).forEach((item, index) => {
						item.pos = slots[index];
					});
				}
				const sideX = side === "left" ? rect.x : rect.x + rect.w;
				const laneOf = (item) => {
					const { route, end, loop } = item.request;
					if (loop || !route || route.kind !== "forward") return null;
					return Math.abs((end === route.srcEnd ? adjacentX(route, "src") : adjacentX(route, "tgt")) - sideX);
				};
				for (const dir of [-1, 1]) {
					const group = items.filter((item) => item.fixed == null && heading(item) === dir && laneOf(item) != null);
					if (group.length < 2) continue;
					const slots = group.map((item) => item.pos).sort((a, b) => (a - b) * dir);
					group.sort((a, b) => laneOf(b) - laneOf(a) || a.request.seq - b.request.seq).forEach((item, index) => {
						item.pos = slots[index];
					});
				}
			}
			if (flowSide && n > 1 && items.some((a) => items.some((b) => a.want < b.want - .5 && a.pos > b.pos + .01))) {
				const order = items.slice().sort((a, b) => a.want - b.want || a.request.seq - b.request.seq || (a.request.order ?? 0) - (b.request.order ?? 0));
				const runs = [];
				let run = [];
				let lo = min;
				for (const item of order) {
					if (item.fixed == null) {
						run.push(item);
						continue;
					}
					runs.push({
						items: run,
						lo,
						hi: item.pos - gap
					});
					run = [];
					lo = item.pos + gap;
				}
				runs.push({
					items: run,
					lo,
					hi: max
				});
				if (runs.some((part) => part.items.length && part.lo + (part.items.length - 1) * gap > part.hi + .01)) {
					const packedHalf = Math.min(spanHalf, gap * (n - 1) / 2);
					order.forEach((item, index) => {
						item.pos = fit(spanMid - packedHalf + 2 * packedHalf * index / (n - 1));
					});
				} else for (const part of runs) {
					const count = part.items.length;
					if (!count) continue;
					const pools = [];
					part.items.forEach((item, index) => {
						pools.push({
							sum: item.want - index * gap,
							count: 1
						});
						while (pools.length > 1) {
							const last = pools[pools.length - 1];
							const prev = pools[pools.length - 2];
							if (prev.sum / prev.count <= last.sum / last.count) break;
							pools.pop();
							prev.sum += last.sum;
							prev.count += last.count;
						}
					});
					const top = part.hi - (count - 1) * gap;
					let index = 0;
					for (const pool of pools) {
						const base = Math.max(part.lo, Math.min(top, pool.sum / pool.count));
						for (let k = 0; k < pool.count; k += 1, index += 1) part.items[index].pos = base + index * gap;
					}
				}
			}
			if (nestedLoops) {
				const ends = items.filter((item) => item.request.loop);
				const slots = ends.map((item) => item.pos).sort((a, b) => a - b);
				ends.sort((a, b) => a.want - b.want).forEach((item, i) => {
					item.pos = slots[i];
				});
			}
			for (const item of items) {
				item.request.pos = item.pos;
				if (item.request.end) {
					item.request.end.pos = item.pos;
					endSlots.set(item.request.end, {
						items,
						gap,
						min,
						max,
						item
					});
				}
			}
		};
		if (model.type === "flowchart" && model.variant !== "agentflow") {
			const hasFixedGlyph = (item) => Boolean(item && shapeGlyphBox(flowOutlineName(item.node?.shape), 1, 1, direction));
			const outerClear = (item, side) => {
				if (!item || item.cluster !== root || item.node?.block || hasFixedGlyph(item)) return false;
				const sign = side === "left" ? -1 : 1;
				if (allItems.some((other) => other !== item && other.rank === item.rank && sign * (anchorX(other) - anchorX(item)) > 0)) return false;
				for (const cluster of clusters.values()) {
					const range = frameRankRanges.get(cluster.id);
					if (range && range.top <= item.rank && range.bottom >= item.rank) {
						const fr = frameRectOf(cluster);
						if (fr && sign * (fr.x + fr.w / 2 - anchorX(item)) > 0) return false;
					}
				}
				return true;
			};
			for (const list of groups.values()) {
				if (list[0].isFrame || isFlowSide(list[0].side)) continue;
				const incoming = list.find((r) => r.route?.kind === "back" && r.end === r.route.tgtEnd);
				if (!incoming) continue;
				const { end, rect, side, route } = incoming;
				if (route.srcEnd.isFrame || !outerClear(end.item, side)) continue;
				if (list.length === 1) {
					route.outerArrival = true;
					route.outerDeparture = groups.get(`N${route.srcEnd.id}|${side}`)?.length === 1 && outerClear(route.srcEnd.item, side);
				} else if (list.length === 2) {
					if (!list.find((r) => r.route?.kind === "forward" && r.end === r.route.srcEnd) || rect.h * .4 < PORT_GAP || rect.h / 2 - PORT_GAP < 9) continue;
					const diamond = isDiamondNode(end.item);
					const topGroup = groups.get(`N${end.id}|top`) || [];
					if (diamond && topGroup.length > 1) continue;
					end.hardCross = -16;
					route.outerArrival = true;
					route.outerDeparture = groups.get(`N${route.srcEnd.id}|${side}`)?.length === 1 && outerClear(route.srcEnd.item, side);
				}
			}
		}
		for (const list of groups.values()) placeSide(list);
		const laneConflict = (self, x, loRank, hiRank) => routes.some((other) => {
			if (other === self || other.kind !== "forward" || !other.lanes.length) return false;
			if (other.srcEnd.rankBottom >= hiRank || other.tgtEnd.rankTop <= loRank) return false;
			for (let i = 0; i < other.lanes.length; i += 1) {
				if (Math.abs(other.lanes[i] - x) >= 5) continue;
				if (i === 0 && !isFlowSide(other.srcEnd.side) && other.lanes.length > 1 && Math.abs(other.lanes[0] - other.lanes[1]) >= .01 && other.srcEnd.rankBottom < loRank) continue;
				return true;
			}
			return false;
		});
		const JOG_MIN = 16.5;
		const canRelocate = (end, value) => {
			const slot = endSlots.get(end);
			if (!slot || end.isFrame || end.hardCross != null || !isFlowSide(end.side)) return false;
			if (!Number.isFinite(value) || value < slot.min - .01 || value > slot.max + .01) return false;
			for (const other of slot.items) {
				if (other === slot.item || other.pos == null) continue;
				if (Math.abs(other.pos - value) < slot.gap - .01) return false;
				if (other.want < slot.item.want - .5 && other.pos > value || other.want > slot.item.want + .5 && other.pos < value) return false;
			}
			return true;
		};
		const relocate = (end, value) => {
			if (!canRelocate(end, value)) return false;
			endSlots.get(end).item.pos = value;
			end.pos = value;
			return true;
		};
		const straighten = (route) => {
			if (route.kind !== "forward" || route.lanes.length < 2) return false;
			const last = route.lanes.length - 1;
			if (route.lanes.length === 2 && isFlowSide(route.srcEnd.side) && isFlowSide(route.tgtEnd.side)) {
				const a = route.lanes[0], b = route.lanes[1];
				if (Math.abs(a - b) < .01) return false;
				const cSrc = endCenterX(route.srcEnd), cTgt = endCenterX(route.tgtEnd);
				for (const x of [
					cTgt,
					cSrc,
					(cSrc + cTgt) / 2
				]) if (canRelocate(route.srcEnd, x) && canRelocate(route.tgtEnd, x) && !laneConflict(route, x, route.srcEnd.rankBottom, route.tgtEnd.rankTop)) {
					relocate(route.srcEnd, x);
					relocate(route.tgtEnd, x);
					route.lanes[0] = route.lanes[1] = x;
					return true;
				}
				if (!laneConflict(route, b, route.srcEnd.rankBottom, route.tgtEnd.rankTop) && relocate(route.srcEnd, b)) {
					route.lanes[0] = b;
					return true;
				}
				if (!laneConflict(route, a, route.srcEnd.rankBottom, route.tgtEnd.rankTop) && relocate(route.tgtEnd, a)) {
					route.lanes[1] = a;
					return true;
				}
				const delta = b - a;
				if (Math.abs(delta) < 16.49) {
					const xSrc = a - Math.sign(delta) * (JOG_MIN - Math.abs(delta));
					if (!laneConflict(route, xSrc, route.srcEnd.rankBottom, route.tgtEnd.rankTop) && relocate(route.srcEnd, xSrc)) {
						route.lanes[0] = xSrc;
						return true;
					}
					const xTgt = b + Math.sign(delta) * (JOG_MIN - Math.abs(delta));
					if (!laneConflict(route, xTgt, route.srcEnd.rankBottom, route.tgtEnd.rankTop) && relocate(route.tgtEnd, xTgt)) {
						route.lanes[1] = xTgt;
						return true;
					}
				}
				return false;
			}
			const pairs = [{
				end: route.srcEnd,
				lane: route.lanes[1],
				mate: route.tgtEnd
			}, {
				end: route.tgtEnd,
				lane: route.lanes[last - 1],
				mate: route.srcEnd
			}];
			let moved = false;
			for (const { end, lane, mate } of pairs) {
				if (!isFlowSide(end.side)) continue;
				const delta = lane - end.pos;
				if (Math.abs(delta) < .01) continue;
				if (relocate(end, lane)) {
					moved = true;
					continue;
				}
				if (Math.abs(delta) >= 16.49) continue;
				if (relocate(end, end.pos - Math.sign(delta) * (JOG_MIN - Math.abs(delta)))) {
					moved = true;
					continue;
				}
				if (route.lanes.length === 2 && relocate(mate, end.pos)) moved = true;
			}
			return moved;
		};
		const laneXOfEnd = (end) => {
			if (isFlowSide(end.side)) return end.pos;
			return sidePortX(endRect(end), end.shape, end.side, end.pos) + (end.side === "left" ? -10 : SIDE_STUB);
		};
		const backSlots = [];
		const channelFor = (route) => {
			const side = route.backSide;
			const lo = Math.min(route.tgtEnd.rankTop, route.srcEnd.rankBottom);
			const hi = Math.max(route.tgtEnd.rankBottom, route.srcEnd.rankTop);
			let edgeX = side === "right" ? -Infinity : Infinity;
			for (const item of allItems) {
				if (item.rank < lo || item.rank > hi) continue;
				const rect = tbRectOf(item);
				if (!Number.isFinite(rect.x) || !Number.isFinite(rect.w)) continue;
				edgeX = side === "right" ? Math.max(edgeX, rect.x + rect.w) : Math.min(edgeX, rect.x);
			}
			for (const cluster of clusters.values()) {
				const frameRect = frameRectOf(cluster);
				if (!frameRect || !Number.isFinite(frameRect.x) || !Number.isFinite(frameRect.w)) continue;
				if (cluster.bottomRank < lo || cluster.topRank > hi) continue;
				edgeX = side === "right" ? Math.max(edgeX, frameRect.x + frameRect.w) : Math.min(edgeX, frameRect.x);
			}
			if (!Number.isFinite(edgeX)) edgeX = 0;
			const need = Math.max(12, route.mids.reduce((best, mid) => mid.kind === "label" ? Math.max(best, mid.bw / 2 + 2) : best, 0));
			const margin = retry?.widenReturns ? Math.max(14, need) : 14;
			let x = edgeX + (side === "right" ? margin : -margin);
			for (let pass = 0; pass < 8; pass += 1) {
				let moved = false;
				for (const slot of backSlots) {
					if (slot.side !== side || slot.hi <= lo || slot.lo >= hi) continue;
					if (Math.abs(slot.x - x) < need + slot.need) {
						x = slot.x + (side === "right" ? 1 : -1) * (need + slot.need);
						moved = true;
					}
				}
				if (!moved) break;
			}
			backSlots.push({
				side,
				lo,
				hi,
				x,
				need
			});
			return x;
		};
		const needsLabelLane = (route, item) => {
			const a = laneXOfEnd(route.srcEnd);
			const b = laneXOfEnd(route.tgtEnd);
			const detour = Math.max(0, item.centerX - Math.max(a, b)) + Math.max(0, Math.min(a, b) - item.centerX);
			if (!routes.some((other) => other !== route && other.lowEnd.id === route.lowEnd.id && other.highEnd.id === route.highEnd.id) && detour > item.bw * 2) return false;
			if (Math.abs(a - b) < item.bw + 2 && detour <= item.bw && routes.some((other) => other.kind === "back" && other.tgtEnd.rankBottom < item.rank && other.srcEnd.rankTop > item.rank)) return true;
			for (const end of [route.srcEnd, route.tgtEnd]) {
				if (!isFlowSide(end.side)) continue;
				for (const other of routes) {
					if (other === route || other.kind !== "forward") continue;
					for (const mate of [other.srcEnd, other.tgtEnd]) {
						if (mate.id !== end.id || mate.side !== end.side) continue;
						if (Math.abs(mate.pos - end.pos) < item.bw / 2 + 5) return true;
					}
				}
			}
			return false;
		};
		for (const route of routes) if (route.kind === "forward") {
			const skipOddDummy = !routes.some((other) => other !== route && other.lowEnd.id === route.lowEnd.id && other.highEnd.id === route.highEnd.id) && !spansRealRank(route);
			route.stops = [
				{ end: route.srcEnd },
				...route.mids.filter((item) => item.kind === "label" ? needsLabelLane(route, item) : !(skipOddDummy && item.rank % 2 === 1)).map((item) => ({ mid: item })),
				{ end: route.tgtEnd }
			];
		} else {
			route.channelX = channelFor(route);
			route.stops = [
				{ end: route.srcEnd },
				{ channel: route.channelX },
				{ end: route.tgtEnd }
			];
		}
		const assignLanes = () => {
			for (const route of routes) {
				route.lanes = route.stops.map((stop) => {
					if (stop.end) return laneXOfEnd(stop.end);
					if (stop.mid) return stop.mid.centerX;
					return stop.channel;
				});
				if (route.outerDeparture) route.lanes[0] = route.channelX;
				if (route.outerArrival) route.lanes[route.lanes.length - 1] = route.channelX;
			}
			for (const route of routes) {
				if (route.kind === "forward" && route.lanes.length === 2 && !isFlowSide(route.srcEnd.side) && !isFlowSide(route.tgtEnd.side)) {
					const [a, b] = route.lanes;
					if ((route.srcEnd.side === "right" ? b > a : b < a) && Math.abs(a - b) < PORT_GAP) route.lanes[0] = b;
				}
				const alignedLabel = route.stops[1]?.mid?.kind === "label" && route.lanes.slice(1).every((x) => Math.abs(x - route.lanes[1]) < .01);
				const unbounded = route.tgtEnd.side === "top" && !route.tgtEnd.isFrame && isDiamondNode(route.tgtEnd.item) || Boolean(route.lateralElbow);
				if (route.kind === "forward" && (route.lanes.length === 2 || alignedLabel && (unbounded || Math.abs(route.lanes[0] - route.lanes[1]) <= 32)) && !isFlowSide(route.srcEnd.side) && isFlowSide(route.tgtEnd.side) && !route.srcEnd.isFrame && !(route.srcEnd.side === "right" && route.srcEnd.item.selfLoops?.length)) {
					const [a, b] = route.lanes;
					const outward = route.srcEnd.side === "right" ? b > a : b < a;
					const lo = Math.min(a, b);
					const hi = Math.max(a, b);
					const blocked = (unbounded ? allItems : realItems).some((item) => {
						if (item === route.srcEnd.item || item.rank !== route.srcEnd.item.rank) return false;
						const rect = tbRectOf(item);
						return rect.x < hi + 8 && rect.x + rect.w > lo - 8;
					}) || laneConflict(route, b, route.srcEnd.rankBottom, route.tgtEnd.rankTop);
					if (outward && (hi - lo <= 32 || unbounded) && !blocked) route.lanes[0] = b;
					const sign = route.srcEnd.side === "right" ? 1 : -1;
					const vertexX = sidePortX(endRect(route.srcEnd), route.srcEnd.shape, route.srcEnd.side, route.srcEnd.pos);
					if (!outward && (b - vertexX) * sign >= 3.99 && !laneConflict(route, b, route.srcEnd.rankBottom, route.tgtEnd.rankTop)) route.lanes[0] = b;
				}
				if (route.kind === "forward" && route.lanes.length >= 2 && isFlowSide(route.srcEnd.side) && !isFlowSide(route.tgtEnd.side) && !route.tgtEnd.isFrame && !(route.tgtEnd.side === "right" && route.tgtEnd.item.selfLoops?.length)) {
					const last = route.lanes.length - 1;
					const a = route.lanes[last - 1];
					const b = route.lanes[last];
					const outward = route.tgtEnd.side === "right" ? a > b : a < b;
					const lo = Math.min(a, b);
					const hi = Math.max(a, b);
					const blocked = allItems.some((item) => {
						if (item === route.tgtEnd.item || item.rank !== route.tgtEnd.item.rank) return false;
						const rect = tbRectOf(item);
						return rect.x < hi + 8 && rect.x + rect.w > lo - 8;
					});
					if (outward && !blocked) route.lanes[last] = a;
				}
				if (route.kind === "back") {
					for (const index of [0, route.lanes.length - 1]) if (Math.abs(route.lanes[index] - route.channelX) < PORT_GAP) route.lanes[index] = route.channelX;
				}
			}
			for (const route of routes) {
				if (route.kind !== "forward") continue;
				const interior = route.stops.slice(1, -1);
				if (!interior.length || interior.some((stop) => !stop.mid || stop.mid.kind !== "dummy")) continue;
				const old = route.lanes[1];
				if (route.lanes.slice(1, -1).some((x) => Math.abs(x - old) > .01)) continue;
				const choices = [route.lanes.at(-1), route.lanes[0]];
				for (const x of choices) {
					if (Math.abs(x - old) < .01 || Math.abs(x - old) >= PORT_GAP) continue;
					const blocked = realItems.some((item) => {
						if (item.rank <= route.srcEnd.rankBottom || item.rank >= route.tgtEnd.rankTop) return false;
						const rect = tbRectOf(item);
						return x > rect.x - 8 && x < rect.x + rect.w + 8;
					});
					const outside = interior.some(({ mid }) => mid.cluster && mid.cluster !== root && (x < mid.slotLeft || x > mid.slotRight));
					if (blocked || outside) continue;
					for (let i = 1; i < route.lanes.length - 1; i += 1) route.lanes[i] = x;
					break;
				}
			}
			for (const list of groups.values()) {
				const side = list[0].side;
				if (isFlowSide(side) || list[0].isFrame || list.length < 2) continue;
				const sign = side === "left" ? -1 : 1;
				const owner = list[0].end?.item;
				if (!owner) continue;
				for (const dir of [-1, 1]) {
					const same = list.filter((r) => r.end && r.route?.kind === "forward" && (r.end.down ? 1 : -1) === dir && r.route.lanes.length >= 2).map((r) => ({
						req: r,
						end: r.end,
						route: r.route,
						idx: r.end === r.route.srcEnd ? 0 : r.route.lanes.length - 1
					}));
					if (same.length < 2) continue;
					if (!same.some((a, i) => same.some((b, j) => j > i && Math.abs(a.route.lanes[a.idx] - b.route.lanes[b.idx]) < 5))) continue;
					same.sort((a, b) => (b.end.pos - a.end.pos) * dir || a.req.seq - b.req.seq);
					const hitsNeighbor = (x) => realItems.some((other) => {
						if (other === owner || other.rank !== owner.rank) return false;
						const r = tbRectOf(other);
						return x > r.x - 4 && x < r.x + r.w + 4;
					});
					const used = [];
					for (const entry of same) {
						let x = entry.route.lanes[entry.idx];
						const peerXs = same.filter((other) => other !== entry).map((other) => other.route.lanes[other.idx]);
						for (let step = 0; step < 6; step += 1) {
							const conflict = used.find((u) => Math.abs(x - u) < 5);
							if (conflict == null) break;
							let nextX = conflict + sign * 12;
							if (hitsNeighbor(nextX)) nextX = conflict + sign * 5;
							while (used.some((u) => Math.abs(nextX - u) < 5) || peerXs.some((p) => Math.abs(nextX - p) < 5 && sign * (p - x) > .01)) nextX += sign * 5;
							x = nextX;
						}
						entry.route.lanes[entry.idx] = x;
						used.push(x);
					}
				}
			}
		};
		assignLanes();
		for (let pass = 0; pass < 4; pass += 1) {
			let moved = false;
			for (const route of routes) if (straighten(route)) moved = true;
			if (!moved) break;
			assignLanes();
		}
		const hasGlyphLabel = (end) => !end.isFrame && Boolean(end.item.node?.label) && Boolean(shapeGlyphBox(flowOutlineName(end.item.node?.shape), 1, 1, direction));
		if (model.type === "flowchart" && model.variant !== "agentflow") for (const route of routes) {
			const { srcEnd, tgtEnd, lanes } = route;
			if (route.kind !== "forward" || lanes.length !== 2 || srcEnd.isFrame || tgtEnd.isFrame || srcEnd.side !== "bottom" || spansRealRank(route)) continue;
			if (!isFlowSide(tgtEnd.side)) {
				if (srcEnd.item.cluster !== tgtEnd.item.cluster) continue;
				if (Math.abs(lanes[0] - lanes[1]) >= .01 || srcEnd.hardCross != null || srcEnd.item.node.block || srcEnd.outward || hasGlyphLabel(srcEnd) || endSlots.get(srcEnd).items.length !== 1) continue;
				const target = endCenterX(srcEnd);
				const stub = laneXOfEnd(tgtEnd);
				const outward = tgtEnd.side === "right" ? target > stub : target < stub;
				const lo = Math.min(target, stub), hi = Math.max(target, stub);
				const blocked = allItems.some((item) => {
					if (item === tgtEnd.item || item.rank !== tgtEnd.item.rank) return false;
					const rect = tbRectOf(item);
					return rect.x < hi + 8 && rect.x + rect.w > lo - 8;
				}) || laneConflict(route, target, srcEnd.rankBottom, tgtEnd.rankTop);
				if (outward && !blocked && relocate(srcEnd, target)) lanes[0] = lanes[1] = target;
				continue;
			}
			if (tgtEnd.side !== "top") continue;
			const r0 = tbRectOf(srcEnd.item), r1 = tbRectOf(tgtEnd.item);
			const c0 = r0.x + r0.w / 2, c1 = r1.x + r1.w / 2;
			if (Math.abs(lanes[0] - lanes[1]) < 24 && (c0 >= r1.x + 6 && c0 <= r1.x + r1.w - 6 || c1 >= r0.x + 6 && c1 <= r0.x + r0.w - 6)) continue;
			for (const [i, end] of [srcEnd, tgtEnd].entries()) {
				if (end.hardCross != null || end.item.node.block || end.outward || hasGlyphLabel(end)) continue;
				if (endSlots.get(end).items.length !== 1) continue;
				const target = endCenterX(end);
				const delta = lanes[1 - i] - target;
				if (Math.abs(delta) < JOG_MIN || delta * (lanes[1 - i] - end.pos) <= 0) continue;
				if (laneConflict(route, target, srcEnd.rankBottom, tgtEnd.rankTop)) continue;
				if (relocate(end, target)) lanes[i] = target;
			}
		}
		const gapTracks = /* @__PURE__ */ new Map();
		const trackAt = (gap, route, index) => {
			if (!Number.isFinite(gap) || gap < 0 || gap > maxRank - 1) return null;
			if (!gapTracks.has(gap)) gapTracks.set(gap, []);
			const track = {
				gap,
				route,
				index,
				y: null
			};
			gapTracks.get(gap).push(track);
			return track;
		};
		const gapBelow = (route, stop) => {
			if (stop.end) {
				if (stop.end.isFrame) return stop.end === route.srcEnd ? stop.end.rankBottom : stop.end.rankTop - 1;
				return stop.end.item.rank;
			}
			return stop.mid.rank;
		};
		const lowerGapTargets = /* @__PURE__ */ new Set();
		for (const route of routes) {
			if (route.kind !== "forward" || route.tgtEnd.isFrame || route.lanes.length < 3) continue;
			const last = route.lanes.length - 1;
			if (Math.abs(route.lanes[last] - route.lanes[last - 1]) >= .01 && gapBelow(route, route.stops[last - 1]) === route.tgtEnd.rankTop - 1) lowerGapTargets.add(route.tgtEnd.item);
		}
		const lowered = /* @__PURE__ */ new Set();
		for (const route of routes) {
			if (route.kind !== "forward" || route.lanes.length !== 2 || route.srcEnd.isFrame || route.tgtEnd.isFrame || Math.abs(route.lanes[1] - route.lanes[0]) < .01 || route.tgtEnd.rankTop - route.srcEnd.rankBottom !== 2) continue;
			const inCount = inRoutes.get(route.tgtEnd.item)?.length || 0;
			const outCount = outRoutes.get(route.srcEnd.item)?.length || 0;
			if (inCount > outCount || inCount > 1 && outCount <= inCount && lowerGapTargets.has(route.tgtEnd.item)) lowered.add(route);
		}
		let lowerPruned = true;
		while (lowerPruned) {
			lowerPruned = false;
			for (const route of [...lowered]) {
				const [x0, x1] = route.lanes;
				const rLo = Math.min(x0, x1), rHi = Math.max(x0, x1);
				const siblings = outRoutes.get(route.srcEnd.item) || [];
				let conflict = false;
				for (const other of siblings) {
					if (other === route || lowered.has(other) || other.lanes.length < 2) continue;
					if (Math.abs(other.lanes[1] - other.lanes[0]) < .01) continue;
					if (gapBelow(other, other.stops[0]) !== route.srcEnd.rankBottom) continue;
					const oLo = Math.min(other.lanes[0], other.lanes[1]), oHi = Math.max(other.lanes[0], other.lanes[1]);
					if (x0 > oLo + .01 && x0 < oHi - .01 || other.lanes[1] > rLo + .01 && other.lanes[1] < rHi - .01) {
						conflict = true;
						break;
					}
				}
				if (conflict) {
					lowered.delete(route);
					lowerPruned = true;
				}
			}
		}
		for (const route of routes) {
			route.tracks = [];
			if (route.kind === "forward") for (let i = 0; i + 1 < route.lanes.length; i += 1) {
				if (Math.abs(route.lanes[i + 1] - route.lanes[i]) < .01) {
					route.tracks.push(null);
					continue;
				}
				let gap = gapBelow(route, route.stops[i]);
				if (i === 0 && lowered.has(route)) gap = route.tgtEnd.rankTop - 1;
				route.tracks.push(trackAt(gap, route, i));
			}
			else {
				const srcGap = route.srcEnd.rankTop - 1;
				const tgtGap = route.tgtEnd.rankBottom;
				const needSrc = Math.abs(route.lanes[1] - route.lanes[0]) >= .01;
				const needTgt = Math.abs(route.lanes[2] - route.lanes[1]) >= .01;
				let srcTrack = null;
				let tgtTrack = null;
				if (srcGap === tgtGap) {
					if (needTgt) tgtTrack = trackAt(tgtGap, route, 1);
					if (needSrc) srcTrack = trackAt(srcGap, route, 0);
				} else {
					if (needSrc) srcTrack = trackAt(srcGap, route, 0);
					if (needTgt) tgtTrack = trackAt(tgtGap, route, 1);
				}
				route.tracks = [srcTrack, tgtTrack];
				if (srcGap === tgtGap && srcTrack && tgtTrack) srcTrack.after = tgtTrack;
			}
		}
		const trackShape = (track) => {
			const { route, index } = track;
			const lanes = route.lanes;
			if (route.kind === "forward") return {
				up: lanes[index],
				down: lanes[index + 1]
			};
			return index === 0 ? {
				up: lanes[1],
				down: lanes[0]
			} : {
				up: lanes[2],
				down: lanes[1]
			};
		};
		const orderTracks = (list) => {
			const n = list.length;
			if (n < 2) return;
			const shapes = list.map((track) => {
				const { up, down } = trackShape(track);
				return {
					up,
					down,
					lo: Math.min(up, down),
					hi: Math.max(up, down)
				};
			});
			const inside = (x, shape) => x > shape.lo + .5 && x < shape.hi - .5;
			const legOverlap = (a, b) => {
				const d = Math.abs(a.down - b.up);
				return d < 1.05 ? 3 : d < 4.5 ? 2 : 0;
			};
			const cost = shapes.map((a) => shapes.map((b) => a === b ? 0 : Number(inside(b.up, a)) + Number(inside(a.down, b)) + legOverlap(a, b)));
			const position = new Map(list.map((track, index) => [track, index]));
			const must = list.map((track) => track.after && position.has(track.after) ? position.get(track.after) : -1);
			const total = (order) => order.reduce((sum, a, i) => sum + order.slice(i + 1).reduce((acc, b) => acc + cost[a][b], 0), 0);
			const identity = list.map((_, index) => index);
			if (total(identity) === 0) return;
			let order;
			if (n <= 12) {
				const full = (1 << n) - 1;
				const best = new Float64Array(1 << n).fill(Infinity);
				best[full] = 0;
				const placeable = (set, t) => !(set & 1 << t) && (must[t] < 0 || set & 1 << must[t]);
				const added = (set, t) => {
					let sum = 0;
					for (let s = 0; s < n; s += 1) if (set & 1 << s) sum += cost[s][t];
					return sum;
				};
				for (let set = full - 1; set >= 0; set -= 1) for (let t = 0; t < n; t += 1) {
					if (!placeable(set, t)) continue;
					best[set] = Math.min(best[set], added(set, t) + best[set | 1 << t]);
				}
				order = [];
				for (let set = 0; set !== full;) {
					let next = -1;
					for (let t = 0; t < n && next < 0; t += 1) if (placeable(set, t) && added(set, t) + best[set | 1 << t] === best[set]) next = t;
					if (next < 0) return;
					order.push(next);
					set |= 1 << next;
				}
			} else {
				order = identity.slice();
				for (let pass = 0, swapped = true; swapped && pass < n; pass += 1) {
					swapped = false;
					for (let i = 0; i + 1 < order.length; i += 1) {
						const a = order[i];
						const b = order[i + 1];
						if (must[b] === a || cost[b][a] >= cost[a][b]) continue;
						order[i] = b;
						order[i + 1] = a;
						swapped = true;
					}
				}
			}
			if (total(order) >= total(identity)) return;
			const sorted = order.map((index) => list[index]);
			list.splice(0, n, ...sorted);
		};
		for (const list of gapTracks.values()) orderTracks(list);
		const lineSeg = (a, b) => ({
			p0: a,
			p1: b,
			c1: {
				x: a.x + (b.x - a.x) / 3,
				y: a.y + (b.y - a.y) / 3
			},
			c2: {
				x: a.x + (b.x - a.x) * 2 / 3,
				y: a.y + (b.y - a.y) * 2 / 3
			},
			kind: "line"
		});
		const arcSeg = (a, b, c1, c2, kind) => ({
			p0: a,
			p1: b,
			c1,
			c2,
			kind
		});
		const simplifyPoints = (points) => {
			const out = [];
			for (const point of points) {
				const last = out[out.length - 1];
				if (last && Math.abs(last.x - point.x) < .01 && Math.abs(last.y - point.y) < .01) continue;
				out.push(point);
				while (out.length >= 3) {
					const c = out[out.length - 1];
					const b = out[out.length - 2];
					const a = out[out.length - 3];
					const sameX = Math.abs(a.x - b.x) < .01 && Math.abs(b.x - c.x) < .01;
					const sameY = Math.abs(a.y - b.y) < .01 && Math.abs(b.y - c.y) < .01;
					if (!sameX && !sameY) break;
					out.splice(out.length - 2, 1);
				}
			}
			return out;
		};
		const runsOf = (points) => {
			const runs = [];
			for (let i = 0; i + 1 < points.length; i += 1) {
				const a = points[i];
				const b = points[i + 1];
				const horizontal = Math.abs(a.y - b.y) < .01;
				const vertical = Math.abs(a.x - b.x) < .01;
				if (!horizontal && !vertical) continue;
				if (Math.hypot(b.x - a.x, b.y - a.y) < .01) continue;
				runs.push({
					horizontal,
					a,
					b
				});
			}
			return runs;
		};
		/** 折线 → 三次段：直线段三等分，拐角 6px 圆角，跨线点拱起 HOP_R。 */
		const segmentsOf = (points, hops) => {
			const out = [];
			const pushStraight = (a, b) => {
				const len = Math.hypot(b.x - a.x, b.y - a.y);
				if (len < .01) return;
				if (!(Math.abs(a.y - b.y) < .01) || !hops || !hops.length) {
					out.push(lineSeg(a, b));
					return;
				}
				const dir = Math.sign(b.x - a.x) || 1;
				const along = (p) => (p.x - a.x) * dir;
				const list = hops.filter((hop) => Math.abs(hop.y - a.y) < .01 && along(hop) > 11 && along(hop) < len - HOP_R - 6).sort((p, q) => along(p) - along(q));
				let cursor = a;
				for (const hop of list) {
					if (along(cursor) > along(hop) - HOP_R - 1) continue;
					const before = {
						x: hop.x - dir * HOP_R,
						y: hop.y
					};
					const after = {
						x: hop.x + dir * HOP_R,
						y: hop.y
					};
					const top = {
						x: hop.x,
						y: hop.y - HOP_R
					};
					out.push(lineSeg(cursor, before));
					out.push(arcSeg(before, top, {
						x: before.x,
						y: before.y - HOP_R * KAPPA
					}, {
						x: top.x - dir * HOP_R * KAPPA,
						y: top.y
					}, "jump"));
					out.push(arcSeg(top, after, {
						x: top.x + dir * HOP_R * KAPPA,
						y: top.y
					}, {
						x: after.x,
						y: after.y - HOP_R * KAPPA
					}, "jump"));
					cursor = after;
				}
				if (Math.hypot(b.x - cursor.x, b.y - cursor.y) > .01) out.push(lineSeg(cursor, b));
			};
			const pts = simplifyPoints(points);
			if (pts.length < 2) return out;
			let cursor = pts[0];
			for (let i = 1; i + 1 < pts.length; i += 1) {
				const p = pts[i];
				const q = pts[i + 1];
				const inLen = Math.hypot(p.x - cursor.x, p.y - cursor.y);
				const outLen = Math.hypot(q.x - p.x, q.y - p.y);
				if (inLen < .01 || outLen < .01) continue;
				const r = Math.min(R_CORNER, inLen / 2, outLen / 2);
				if (r < .5) {
					pushStraight(cursor, p);
					cursor = p;
					continue;
				}
				const uIn = {
					x: (p.x - cursor.x) / inLen,
					y: (p.y - cursor.y) / inLen
				};
				const uOut = {
					x: (q.x - p.x) / outLen,
					y: (q.y - p.y) / outLen
				};
				const a = {
					x: p.x - uIn.x * r,
					y: p.y - uIn.y * r
				};
				const b = {
					x: p.x + uOut.x * r,
					y: p.y + uOut.y * r
				};
				pushStraight(cursor, a);
				out.push(arcSeg(a, b, {
					x: a.x + uIn.x * r * KAPPA,
					y: a.y + uIn.y * r * KAPPA
				}, {
					x: b.x - uOut.x * r * KAPPA,
					y: b.y - uOut.y * r * KAPPA
				}, "corner"));
				cursor = b;
			}
			pushStraight(cursor, pts[pts.length - 1]);
			return out;
		};
		const tbPortPoint = (end, other) => {
			const rect = endRect(end);
			if (end.isFrame && !isFlowSide(end.side)) {
				const otherRect = other ? endRect(other) : null;
				const wantY = otherRect ? otherRect.y + otherRect.h / 2 : rect.y + rect.h / 2;
				const half = Math.max(0, rect.h / 2 - 16);
				return borderPort(rect, end.shape, end.side, clampTo(wantY - (rect.y + rect.h / 2), -half, half));
			}
			return borderPort(rect, end.shape, end.side, end.pos);
		};
		const stopY = (stop, other) => {
			if (stop.end) return tbPortPoint(stop.end, other).y;
			if (stop.mid) return stop.mid.cy;
			return null;
		};
		/** 最后一道保险：端口被边框限制后与车道错开时插拐点，保证不出现斜线也不沿目标顶边切向贴边 */
		const axisAlign = (points, flowEnd = false) => {
			const out = [];
			for (let i = 0; i < points.length; i += 1) {
				const point = points[i];
				const last = out[out.length - 1];
				if (last && Math.abs(last.x - point.x) > .01 && Math.abs(last.y - point.y) > .01) {
					if (i === points.length - 1 && flowEnd) {
						const midY = (last.y + point.y) / 2;
						out.push({
							x: last.x,
							y: midY
						}, {
							x: point.x,
							y: midY
						});
					} else out.push({
						x: last.x,
						y: point.y
					});
				}
				out.push(point);
			}
			return out;
		};
		/** 端口 / 虚拟点 → 直角折线；横移一律走本层间的轨道（R6）。 */
		const pathOf = (route) => {
			const pts = [];
			const start = tbPortPoint(route.srcEnd, route.tgtEnd);
			const end = tbPortPoint(route.tgtEnd, route.srcEnd);
			pts.push(start);
			let cursor = route.lanes[0];
			if (!isFlowSide(route.srcEnd.side)) pts.push({
				x: cursor,
				y: start.y
			});
			for (let i = 0; i + 1 < route.lanes.length; i += 1) {
				const next = Math.abs(route.lanes[i + 1] - cursor) < 1 ? cursor : route.lanes[i + 1];
				if (Math.abs(next - cursor) > .01) {
					const track = route.tracks[i];
					let y = track ? track.y : null;
					if (y == null) {
						const otherOf = (stop) => stop.end ? stop.end === route.srcEnd ? route.tgtEnd : route.srcEnd : null;
						const a = stopY(route.stops[i], otherOf(route.stops[i]));
						const b = stopY(route.stops[i + 1], otherOf(route.stops[i + 1]));
						y = a != null && b != null ? (a + b) / 2 : (a ?? b ?? 0) + 20;
					}
					pts.push({
						x: cursor,
						y
					});
					pts.push({
						x: next,
						y
					});
				}
				cursor = next;
			}
			if (!isFlowSide(route.tgtEnd.side)) pts.push({
				x: cursor,
				y: end.y
			});
			else if (Math.abs(end.x - cursor) > .01 && Math.abs(end.x - cursor) < 1.5) end.x = cursor;
			pts.push(end);
			return simplifyPoints(axisAlign(pts, isFlowSide(route.tgtEnd.side)));
		};
		const tbTitleRect = (cluster) => {
			const vr = cluster.visualRect;
			if (!vr) return null;
			const titleH = cluster.titleLines.length * 17 + (cluster.descLines.length ? 4 + cluster.descLines.length * 16 : 0);
			const rect = {
				x: vr.x + FRAME_PAD,
				y: vr.y + 10,
				w: Math.max(cluster.titleW, cluster.descW || 0, 1),
				h: Math.max(titleH, 1)
			};
			if (direction === "BT") return {
				x: rect.x,
				y: H - rect.y - rect.h,
				w: rect.w,
				h: rect.h
			};
			if (direction === "LR") return {
				x: rect.y,
				y: rect.x,
				w: rect.h,
				h: rect.w
			};
			if (direction === "RL") return {
				x: rect.y,
				y: W - rect.x - rect.w,
				w: rect.h,
				h: rect.w
			};
			return rect;
		};
		const hitsRun = (rect, points) => runsOf(points).some((run) => {
			const x1 = Math.min(run.a.x, run.b.x);
			const x2 = Math.max(run.a.x, run.b.x);
			const y1 = Math.min(run.a.y, run.b.y);
			const y2 = Math.max(run.a.y, run.b.y);
			if (x2 < rect.x + .5 || x1 > rect.x + rect.w - .5) return false;
			if (y2 < rect.y + .5 || y1 > rect.y + rect.h - .5) return false;
			return true;
		});
		return {
			routes,
			loops,
			gapTracks,
			build: () => {
				for (const route of routes) route.points = pathOf(route);
				const loopResults = loops.map((loop) => {
					const rect = tbRectOf(loop.item);
					const shape = shapeOf(loop.item);
					const outerX = rect.x + rect.w + loop.extent;
					const pathAt = (from, to) => {
						const a = borderPort(rect, shape, "right", from);
						const b = borderPort(rect, shape, "right", to);
						return simplifyPoints([
							a,
							{
								x: outerX,
								y: a.y
							},
							{
								x: outerX,
								y: b.y
							},
							b
						]);
					};
					let points = pathAt(loop.upper.pos, loop.lower.pos);
					if (retry?.narrow && loop.item.loopPlans.length === 1 && shape.startsWith("flow:") && shapeGlyphBox(shape.slice(5), 1, 1, direction)) {
						const mid = (loop.upper.pos + loop.lower.pos) / 2;
						const span = (loop.lower.pos - loop.upper.pos) / 2;
						if (span > 8) {
							const half = Math.max(8, span * .75);
							points = pathAt(mid - half, mid + half);
						}
					}
					if (loop.item.loopPlans.length === 1) {
						const near = routes.filter((route) => [route.srcEnd, route.tgtEnd].some((end) => end.item === loop.item && !end.isFrame));
						const markers = near.flatMap((route) => edgeMarkerTris(route.le.edge, segmentsOf(route.points, [])));
						const tips = near.flatMap((route) => [route.points[0], route.points.at(-1)]);
						const legs = (path) => runsOf(path).map(({ a, b }) => ({
							p0: a,
							p1: b
						}));
						const nearLegs = near.flatMap((route) => legs(route.points));
						const clashes = (path) => legs(path).some((leg) => nearLegs.some((other) => crosses(leg, other))) || edgeMarkerTris(loop.edge, segmentsOf(path, [])).some((tri) => markers.some((other) => triOverlap(tri, other)));
						if (clashes(points)) {
							const mid = (loop.upper.pos + loop.lower.pos) / 2;
							for (let half = (loop.lower.pos - loop.upper.pos) / 2 - 2; half >= 8; half -= 2) {
								const path = pathAt(mid - half, mid + half);
								if (clashes(path) || [path[0], path.at(-1)].some((p) => tips.some((tip) => Math.hypot(p.x - tip.x, p.y - tip.y) < 9))) continue;
								points = path;
								break;
							}
						}
					}
					const upper = points[0], lower = points.at(-1);
					const lines = loop.labelLines;
					let labelRect = null;
					if (lines.length) labelRect = {
						x: outerX - loop.labelW / 2,
						y: (upper.y + lower.y) / 2 - loop.labelH / 2,
						w: loop.labelW,
						h: loop.labelH
					};
					loop.points = points;
					loop.labelRect = labelRect;
					return loop;
				});
				const runList = [];
				for (const route of routes) for (const run of runsOf(route.points)) runList.push({
					run,
					key: route
				});
				for (const loop of loopResults) for (const run of runsOf(loop.points)) runList.push({
					run,
					key: loop
				});
				const hopsOf = /* @__PURE__ */ new Map();
				const allEnds = [];
				for (const entry of runList) allEnds.push(entry.run.a, entry.run.b);
				for (const { run, key } of runList) {
					if (!run.horizontal) continue;
					const lo = Math.min(run.a.x, run.b.x);
					const hi = Math.max(run.a.x, run.b.x);
					const y = run.a.y;
					const list = [];
					for (const other of runList) {
						if (other.key === key || other.run.horizontal) continue;
						const x = other.run.a.x;
						if (x < lo + HOP_R + 14 || x > hi - HOP_R - 14) continue;
						const y1 = Math.min(other.run.a.y, other.run.b.y);
						const y2 = Math.max(other.run.a.y, other.run.b.y);
						if (y < y1 + HOP_R + 10 || y > y2 - HOP_R - 10) continue;
						if (allEnds.some((point) => Math.hypot(point.x - x, point.y - y) < 20)) continue;
						list.push({
							x,
							y
						});
					}
					if (!list.length) continue;
					const previous = hopsOf.get(key) || [];
					hopsOf.set(key, previous.concat(list));
				}
				const routeBySeq = new Map(routes.map((route) => [route.le.edge.seq, route]));
				const labelRoute = /* @__PURE__ */ new Map();
				for (const item of allItems) {
					if (item.kind !== "label") continue;
					const route = routeBySeq.get(item.edge.seq);
					if (route) labelRoute.set(item, route);
				}
				const labelRects = /* @__PURE__ */ new Map();
				const cubicAt = (segment, t) => {
					const u = 1 - t;
					const a = u * u * u;
					const b = 3 * u * u * t;
					const c = 3 * u * t * t;
					const d = t * t * t;
					return {
						x: a * segment.p0.x + b * segment.c1.x + c * segment.c2.x + d * segment.p1.x,
						y: a * segment.p0.y + b * segment.c1.y + c * segment.c2.y + d * segment.p1.y
					};
				};
				const renderedByRoute = new Map(routes.map((route) => [route, segmentsOf(route.points, hopsOf.get(route) || [])]));
				const frameRects = [...clusters.values()].map((cluster) => cluster.rect).filter(Boolean);
				const titleRects = [];
				for (const cluster of clusters.values()) {
					const title = tbTitleRect(cluster);
					if (title) titleRects.push(title);
				}
				const markerFootprints = (route) => {
					const edge = route.le.edge;
					const pts = route.points;
					if (!pts || pts.length < 2) return [];
					const boxes = [];
					const pushEnd = (isEnd) => {
						if (!(isEnd ? (edge.endMark ?? (edge.endArrow === false ? "none" : "point")) !== "none" : (edge.startMark ?? (edge.startArrow ? "point" : "none")) !== "none")) return;
						const tip = isEnd ? pts[pts.length - 1] : pts[0];
						const nbr = isEnd ? pts[pts.length - 2] : pts[1];
						const len = Math.hypot(nbr.x - tip.x, nbr.y - tip.y);
						if (len < .01) return;
						const u = (nbr.x - tip.x) / len, v = (nbr.y - tip.y) / len;
						const ex = tip.x + 8 * u, ey = tip.y + 8 * v;
						const padX = 4 * Math.abs(v) + 1.5, padY = 4 * Math.abs(u) + 1.5;
						const x0 = Math.min(tip.x, ex) - padX, x1 = Math.max(tip.x, ex) + padX;
						const y0 = Math.min(tip.y, ey) - padY, y1 = Math.max(tip.y, ey) + padY;
						boxes.push({
							x: x0,
							y: y0,
							w: x1 - x0,
							h: y1 - y0
						});
					};
					pushEnd(false);
					pushEnd(true);
					return boxes;
				};
				const routeMarkers = new Map(routes.map((route) => [route, markerFootprints(route)]));
				const fits = (item, route, rect) => {
					for (const node of realItems) if (boxesOverlap(rect, tbRectOf(node), 2)) return false;
					for (const mb of routeMarkers.get(route) || []) if (boxesOverlap(rect, mb, 0)) return false;
					for (const [other, otherRect] of labelRects) if (other !== item && boxesOverlap(rect, otherRect, 3)) return false;
					for (const loop of loopResults) if (loop.labelRect && boxesOverlap(rect, loop.labelRect, 3)) return false;
					for (const title of titleRects) if (boxesOverlap(rect, title, 2)) return false;
					for (const frame of frameRects) {
						if (!boxesOverlap(rect, frame, 1)) continue;
						if (!(rect.x >= frame.x - .5 && rect.y >= frame.y - .5 && rect.x + rect.w <= frame.x + frame.w + .5 && rect.y + rect.h <= frame.y + frame.h + .5)) return false;
					}
					for (const other of routes) {
						if (other === route) continue;
						if (hitsRun(rect, other.points)) return false;
						for (const segment of renderedByRoute.get(other) || []) {
							if (segment.kind === "line") continue;
							for (let i = 0; i <= 12; i += 1) {
								const point = cubicAt(segment, i / 12);
								if (point.x > rect.x - 1 && point.x < rect.x + rect.w + 1 && point.y > rect.y - 1 && point.y < rect.y + rect.h + 1) return false;
							}
						}
					}
					for (const loop of loopResults) if (hitsRun(rect, loop.points)) return false;
					return true;
				};
				for (const [item, route] of labelRoute) {
					const width = item.bw;
					const height = item.bh;
					const pref = {
						x: route.kind === "back" ? route.channelX : item.centerX,
						y: item.cy
					};
					let best = null;
					let bestDistance = Infinity;
					let fallback = null;
					let fallbackDistance = Infinity;
					const corners = route.points.slice(1, -1);
					for (const run of runsOf(route.points)) {
						const len = Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y);
						const steps = Math.max(1, Math.ceil(len / 6));
						for (let step = 0; step <= steps; step += 1) {
							const t = step / steps;
							const px = run.a.x + (run.b.x - run.a.x) * t;
							const py = run.a.y + (run.b.y - run.a.y) * t;
							const nearCorner = corners.some((corner) => Math.hypot(corner.x - px, corner.y - py) < R_CORNER + height / 2 + 2);
							const distance = Math.hypot(px - pref.x, py - pref.y) + (nearCorner ? 14 : 0);
							const candidate = {
								x: px - width / 2,
								y: py - height / 2,
								w: width,
								h: height
							};
							if (distance < fallbackDistance) {
								fallback = candidate;
								fallbackDistance = distance;
							}
							if (distance >= bestDistance) continue;
							if (!fits(item, route, candidate)) continue;
							best = candidate;
							bestDistance = distance;
						}
					}
					const chosen = best || fallback;
					if (!chosen) continue;
					const segments = renderedByRoute.get(route) || [];
					let nearestPoint = null;
					let nearestDistance = Infinity;
					for (const segment of segments) {
						const span = Math.hypot(segment.p1.x - segment.p0.x, segment.p1.y - segment.p0.y);
						const steps = Math.max(8, Math.min(80, Math.ceil(span / 2)));
						for (let step = 0; step <= steps; step += 1) {
							const point = cubicAt(segment, step / steps);
							const distance = Math.hypot(point.x - (chosen.x + width / 2), point.y - (chosen.y + height / 2));
							if (distance < nearestDistance) {
								nearestDistance = distance;
								nearestPoint = point;
							}
						}
					}
					if (nearestPoint && nearestDistance > .05 && nearestDistance < 8) {
						chosen.x += nearestPoint.x - (chosen.x + width / 2);
						chosen.y += nearestPoint.y - (chosen.y + height / 2);
					}
					labelRects.set(item, chosen);
				}
				for (const [item, route] of labelRoute) {
					const rect = labelRects.get(item);
					if (!rect) continue;
					const segments = renderedByRoute.get(route) || [];
					let point = null;
					let distance = Infinity;
					for (const segment of segments) {
						const span = Math.hypot(segment.p1.x - segment.p0.x, segment.p1.y - segment.p0.y);
						const steps = Math.max(8, Math.min(80, Math.ceil(span / 2)));
						for (let step = 0; step <= steps; step += 1) {
							const at = cubicAt(segment, step / steps);
							const gap = Math.hypot(at.x - (rect.x + rect.w / 2), at.y - (rect.y + rect.h / 2));
							if (gap < distance) {
								distance = gap;
								point = at;
							}
						}
					}
					if (!point || distance <= .05 || distance > 24) continue;
					rect.x += point.x - (rect.x + rect.w / 2);
					rect.y += point.y - (rect.y + rect.h / 2);
				}
				return {
					routes: routes.map((route) => ({
						le: route.le,
						start: route.points[0],
						end: route.points[route.points.length - 1],
						points: route.points,
						segments: segmentsOf(route.points, hopsOf.get(route) || [])
					})),
					loops: loopResults.map((loop) => ({
						edge: loop.edge,
						item: loop.item,
						start: loop.points[0],
						end: loop.points[loop.points.length - 1],
						points: loop.points,
						segments: segmentsOf(loop.points, hopsOf.get(loop) || []),
						labelRect: loop.labelRect,
						labelLines: loop.labelLines
					})),
					labels: labelRects
				};
			}
		};
	})();
	const rankHeight = (r) => (rankItems.get(r) || []).reduce((best, item) => Math.max(best, item.bh), 0);
	const rankReal = (r) => (rankItems.get(r) || []).some((item) => item.kind === "real");
	const rankLabel = (r) => (rankItems.get(r) || []).some((item) => item.kind === "label");
	const baseGap = (a, b) => {
		if (model.type === "er" && (rankReal(a) || rankReal(b))) return rankReal(a) && rankReal(b) ? 60 : 38;
		if (rankReal(a) && rankReal(b)) return 34;
		if (rankReal(a) || rankReal(b)) return 20;
		if (rankLabel(a) || rankLabel(b)) return 16;
		return 16;
	};
	const topExt = (cluster) => {
		if (cluster === root) return 0;
		if (isLR) return 12;
		return model.type === "er" && direction === "BT" ? 12 : cluster.titleBand;
	};
	const bottomExt = (cluster) => cluster === root ? 0 : model.type === "er" && direction === "BT" ? cluster.titleBand : 12;
	for (const cluster of clusters.values()) {
		const items = realItems.filter((item) => isDescendantOf(item.cluster, cluster));
		if (!items.length) {
			cluster.topRank = Infinity;
			cluster.bottomRank = -Infinity;
			continue;
		}
		cluster.topRank = Math.min(...items.map((item) => item.rank));
		cluster.bottomRank = Math.max(...items.map((item) => item.rank));
	}
	const stackTop = (cluster) => {
		let nested = 0;
		for (const child of cluster.children) if (child.topRank === cluster.topRank && Number.isFinite(child.topRank)) nested = Math.max(nested, stackTop(child));
		return topExt(cluster) + nested;
	};
	const stackBottom = (cluster) => {
		let nested = 0;
		for (const child of cluster.children) if (child.bottomRank === cluster.bottomRank && Number.isFinite(child.bottomRank)) nested = Math.max(nested, stackBottom(child));
		return bottomExt(cluster) + nested;
	};
	const gapExtra = /* @__PURE__ */ new Map();
	for (let r = 0; r < maxRank; r += 1) {
		const topNeed = [...clusters.values()].filter((cluster) => cluster.topRank === r + 1).reduce((best, cluster) => Math.max(best, stackTop(cluster)), 0);
		const bottomNeed = [...clusters.values()].filter((cluster) => cluster.bottomRank === r).reduce((best, cluster) => Math.max(best, stackBottom(cluster)), 0);
		let sweep = 0;
		if (model.type === "er") for (const a of rankItems.get(r) || []) for (const b of a.down) sweep = Math.max(sweep, Math.abs(anchorX(a) - anchorX(b)));
		gapExtra.set(r, Math.max(topNeed, bottomNeed, Math.min(96, sweep / 5 - 32)));
	}
	const boundaryPairs = /* @__PURE__ */ new Map();
	for (const le of layoutEdges) {
		if (!le.fromItem || !le.toItem) continue;
		const from = Math.min(le.fromItem.rank, le.toItem.rank);
		const to = Math.max(le.fromItem.rank, le.toItem.rank);
		const fromId = le.edge.from;
		const toId = le.edge.to;
		const key = fromId < toId ? `${fromId}<->${toId}` : `${toId}<->${fromId}`;
		for (let r = from; r < to; r += 1) {
			if (!boundaryPairs.has(r)) boundaryPairs.set(r, /* @__PURE__ */ new Map());
			const counts = boundaryPairs.get(r);
			counts.set(key, (counts.get(key) || 0) + 1);
		}
	}
	for (const [r, counts] of boundaryPairs) {
		const maxParallel = Math.max(...counts.values());
		if (maxParallel <= 3) continue;
		gapExtra.set(r, Math.max(gapExtra.get(r) || 0, (maxParallel - 3) * 24));
	}
	if (ortho) {
		const fwdLabelsByRank = /* @__PURE__ */ new Map();
		for (const route of ortho.routes) {
			if (route.kind !== "forward") continue;
			for (const mid of route.mids) {
				if (mid.kind !== "label") continue;
				if (!fwdLabelsByRank.has(mid.rank)) fwdLabelsByRank.set(mid.rank, []);
				fwdLabelsByRank.get(mid.rank).push(mid);
			}
		}
		for (const route of ortho.routes) {
			if (route.kind !== "back") continue;
			for (const mid of route.mids) {
				if (mid.kind !== "label") continue;
				const peers = fwdLabelsByRank.get(mid.rank);
				if (!peers?.length) continue;
				const bLo = route.channelX - mid.bw / 2 - 4, bHi = route.channelX + mid.bw / 2 + 4;
				if (!peers.some((p) => p.centerX - p.bw / 2 < bHi && p.centerX + p.bw / 2 > bLo)) continue;
				const add = Math.ceil((mid.bh + 14) / 2);
				for (const g of [mid.rank - 1, mid.rank]) if (g >= 0 && g < maxRank) gapExtra.set(g, Math.max(gapExtra.get(g) || 0, add));
			}
		}
	}
	const y = /* @__PURE__ */ new Map([[0, 0]]);
	for (let r = 1; r <= maxRank; r += 1) y.set(r, y.get(r - 1) + rankHeight(r - 1) / 2 + baseGap(r - 1, r) + (gapExtra.get(r - 1) || 0) + rankHeight(r) / 2);
	for (const item of allItems) item.cy = y.get(item.rank);
	const computeFrameRect = (cluster) => {
		for (const child of cluster.children) computeFrameRect(child);
		if (cluster === root) {
			cluster.rect = null;
			return;
		}
		const items = allItems.filter((item) => isDescendantOf(item.cluster, cluster));
		if (!items.length) {
			cluster.rect = null;
			return;
		}
		let top = Math.min(...items.map((item) => item.cy - item.bh / 2));
		let bottom = Math.max(...items.map((item) => item.cy + item.bh / 2));
		for (const child of cluster.children) {
			if (!child.rect) continue;
			top = Math.min(top, child.rect.y);
			bottom = Math.max(bottom, child.rect.y + child.rect.h);
		}
		cluster.rect = {
			x: cluster.left,
			y: top - topExt(cluster),
			w: cluster.width,
			h: bottom + bottomExt(cluster) - (top - topExt(cluster))
		};
	};
	computeFrameRect(root);
	if (ortho) {
		const trackWindow = (gap) => {
			let lo = -Infinity;
			let hi = Infinity;
			for (const item of rankItems.get(gap) || []) lo = Math.max(lo, item.cy + item.bh / 2);
			for (const item of rankItems.get(gap + 1) || []) hi = Math.min(hi, item.cy - item.bh / 2);
			for (const cluster of clusters.values()) {
				if (!cluster.rect) continue;
				if (cluster.topRank === gap + 1) hi = Math.min(hi, cluster.rect.y - 6);
				if (cluster.bottomRank === gap) lo = Math.max(lo, cluster.rect.y + cluster.rect.h + 6);
			}
			return {
				lo,
				hi
			};
		};
		const neededOf = (list) => (list.length - 1) * 12 + 32;
		for (let pass = 0; pass < 10; pass += 1) {
			let grown = false;
			for (let gap = 0; gap < maxRank; gap += 1) {
				const list = ortho.gapTracks.get(gap);
				if (!list || !list.length) continue;
				const window = trackWindow(gap);
				const need = neededOf(list);
				if (window.hi - window.lo >= need - 1e-6) continue;
				gapExtra.set(gap, (gapExtra.get(gap) || 0) + (need - (window.hi - window.lo)) + 2);
				grown = true;
				y.set(0, 0);
				for (let r = 1; r <= maxRank; r += 1) y.set(r, y.get(r - 1) + rankHeight(r - 1) / 2 + baseGap(r - 1, r) + (gapExtra.get(r - 1) || 0) + rankHeight(r) / 2);
				for (const item of allItems) item.cy = y.get(item.rank);
				computeFrameRect(root);
			}
			if (!grown) break;
		}
		const gapWindow = /* @__PURE__ */ new Map();
		for (const [gap, list] of ortho.gapTracks) {
			const window = trackWindow(gap);
			gapWindow.set(gap, window);
			const step = Math.max(12, Math.min(16, (window.hi - window.lo - 32) / Math.max(1, list.length - 1)));
			const span = (list.length - 1) * step;
			const start = window.lo + Math.max(16, (window.hi - window.lo - span) / 2);
			list.forEach((track, index) => {
				track.y = start + index * step;
			});
		}
		const allTracks = [];
		for (const [gap, list] of ortho.gapTracks) for (const track of list) allTracks.push({
			gap,
			track
		});
		allTracks.sort((a, b) => a.track.y - b.track.y);
		for (let i = 1; i < allTracks.length; i += 1) {
			const prev = allTracks[i - 1].track;
			const current = allTracks[i];
			const need = 12 - (current.track.y - prev.y);
			if (need <= .01) continue;
			const window = gapWindow.get(current.gap);
			if (!window) continue;
			const next = Math.min(window.hi - 6, current.track.y + need);
			current.track.y = Math.max(current.track.y, next);
		}
	}
	const tbBoxes = [];
	for (const item of realItems) {
		const cross = isLR ? item.th : item.tw;
		const flow = isLR ? item.tw : item.th;
		item.tbVisual = {
			x: item.centerX + (item.offsetCross || 0) - cross / 2,
			y: item.cy - flow / 2,
			w: cross,
			h: flow
		};
		tbBoxes.push(item.tbVisual);
	}
	const labelItems = dummyItems.filter((item) => item.kind === "label");
	for (const item of labelItems) {
		const cross = isLR ? item.th : item.tw;
		const flow = isLR ? item.tw : item.th;
		item.tbVisual = {
			x: item.centerX - cross / 2,
			y: item.cy - flow / 2,
			w: cross,
			h: flow
		};
		tbBoxes.push(item.tbVisual);
	}
	for (const item of allItems) tbBoxes.push({
		x: item.centerX - item.bw / 2,
		y: item.cy - item.bh / 2,
		w: item.bw,
		h: item.bh
	});
	for (const cluster of clusters.values()) if (cluster.rect) tbBoxes.push(cluster.rect);
	let tbMinX = Math.min(...tbBoxes.map((box) => box.x));
	let tbMinY = Math.min(...tbBoxes.map((box) => box.y));
	let tbMaxX = Math.max(...tbBoxes.map((box) => box.x + box.w));
	let tbMaxY = Math.max(...tbBoxes.map((box) => box.y + box.h));
	const shiftX = -tbMinX;
	const shiftY = -tbMinY;
	const W = tbMaxX - tbMinX;
	const H = tbMaxY - tbMinY;
	const transformPoint = (x, yy) => {
		const nx = x + shiftX;
		const ny = yy + shiftY;
		if (direction === "BT") return {
			x: nx,
			y: H - ny
		};
		if (direction === "LR") return {
			x: ny,
			y: nx
		};
		if (direction === "RL") return {
			x: W - ny,
			y: nx
		};
		return {
			x: nx,
			y: ny
		};
	};
	const transformRect = (rect) => {
		const x1 = rect.x + shiftX;
		const y1 = rect.y + shiftY;
		x1 + rect.w;
		const y2 = y1 + rect.h;
		if (direction === "BT") return {
			x: x1,
			y: H - y2,
			w: rect.w,
			h: rect.h
		};
		if (direction === "LR") return {
			x: y1,
			y: x1,
			w: rect.h,
			h: rect.w
		};
		if (direction === "RL") return {
			x: W - y2,
			y: x1,
			w: rect.h,
			h: rect.w
		};
		return {
			x: x1,
			y: y1,
			w: rect.w,
			h: rect.h
		};
	};
	const visualNodes = /* @__PURE__ */ new Map();
	for (const item of realItems) {
		const rect = transformRect(item.tbVisual);
		item.visualRect = rect;
		const anchor = transformPoint(item.centerX + (item.offsetCross || 0), item.cy);
		item.vx = anchor.x;
		item.vy = anchor.y;
		visualNodes.set(item.node.id, {
			item,
			rect
		});
	}
	const visualLabels = /* @__PURE__ */ new Map();
	for (const item of labelItems) {
		const rect = transformRect(item.tbVisual);
		item.visualRect = rect;
		const anchor = transformPoint(item.centerX, item.cy);
		item.vx = anchor.x;
		item.vy = anchor.y;
		visualLabels.set(item, {
			item,
			rect
		});
	}
	for (const item of dummyItems) {
		if (item.kind === "label") continue;
		const anchor = transformPoint(item.centerX, item.cy);
		item.vx = anchor.x;
		item.vy = anchor.y;
	}
	const visualFrames = /* @__PURE__ */ new Map();
	for (const cluster of clusters.values()) {
		if (!cluster.rect) continue;
		const rect = transformRect(cluster.rect);
		const titleH = cluster.titleLines.length * 17 + (cluster.descLines.length ? 4 + cluster.descLines.length * 16 : 0);
		const titleRect = {
			x: rect.x + FRAME_PAD,
			y: rect.y + 10,
			w: Math.max(cluster.titleW, cluster.descW || 0, 1),
			h: Math.max(titleH, 1)
		};
		cluster.visualRect = rect;
		cluster.visualTitleRect = titleRect;
		visualFrames.set(cluster.id, {
			cluster,
			rect,
			titleRect
		});
	}
	let selfResults = [];
	const clampValue = (value, min, max) => Math.max(min, Math.min(max, value));
	const centerOfRect = (rect) => ({
		x: rect.x + rect.w / 2,
		y: rect.y + rect.h / 2
	});
	const boxesOverlap = (a, b, pad = 0) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
	if (ortho) {
		const built = ortho.build();
		const toVisual = (point) => transformPoint(point.x, point.y);
		const toVisualSegments = (segments) => segments.map((seg) => ({
			p0: toVisual(seg.p0),
			p1: toVisual(seg.p1),
			c1: toVisual(seg.c1),
			c2: toVisual(seg.c2),
			kind: seg.kind
		}));
		for (const route of built.routes) {
			const { le } = route;
			le.start = toVisual(route.start);
			le.end = toVisual(route.end);
			le.points = route.points.map(toVisual);
			le.segments = toVisualSegments(route.segments);
		}
		for (const [item, rect] of built.labels) {
			item.visualRect = transformRect(rect);
			item.vx = item.visualRect.x + item.visualRect.w / 2;
			item.vy = item.visualRect.y + item.visualRect.h / 2;
		}
		selfResults = built.loops.map((loop) => ({
			edge: loop.edge,
			item: loop.item,
			start: toVisual(loop.start),
			end: toVisual(loop.end),
			points: loop.points.map(toVisual),
			segments: toVisualSegments(loop.segments),
			labelRect: loop.labelRect ? transformRect(loop.labelRect) : null,
			labelLines: loop.labelLines
		}));
	} else {
		const endpointSide = (center, adjacent) => {
			if (isLR) return adjacent.x >= center.x ? "right" : "left";
			return adjacent.y >= center.y ? "bottom" : "top";
		};
		const nodePort = (item, side, cross) => {
			const rect = item.visualRect;
			const cx = rect.x + rect.w / 2;
			const cy = rect.y + rect.h / 2;
			const halfW = rect.w / 2;
			const halfH = rect.h / 2;
			const shape = item.node.shape;
			const diamond = shape === "diamond" || item.node.kind === "choice";
			const circle = shape === "circle" || item.node.kind === "start" || item.node.kind === "end";
			if (side === "top" || side === "bottom") {
				const x = clampValue(cross, cx - halfW * .96, cx + halfW * .96);
				let y = side === "top" ? rect.y : rect.y + rect.h;
				if (diamond) {
					const dx = Math.min(halfW * .96, Math.abs(x - cx));
					y = cy + (side === "top" ? -1 : 1) * halfH * (1 - dx / halfW);
				} else if (circle) {
					const dx = Math.min(halfW * .96, Math.abs(x - cx));
					const ry = halfH * Math.sqrt(Math.max(0, 1 - (dx / halfW) ** 2));
					y = cy + (side === "top" ? -1 : 1) * ry;
				} else if (shape === "hexagon") {
					const flat = halfW - Math.min(16, halfW * .35);
					const dx = Math.abs(x - cx);
					if (dx > flat) {
						const t = Math.min(1, (dx - flat) / Math.max(1, halfW - flat));
						y = cy + (side === "top" ? -1 : 1) * halfH * t;
					}
				}
				return {
					x,
					y
				};
			}
			const y = clampValue(cross, cy - halfH * .96, cy + halfH * .96);
			let x = side === "left" ? rect.x : rect.x + rect.w;
			if (diamond) {
				const dy = Math.min(halfH * .82, Math.abs(y - cy));
				x = cx + (side === "left" ? -1 : 1) * halfW * (1 - dy / halfH);
			} else if (circle) {
				const dy = Math.min(halfH * .84, Math.abs(y - cy));
				const rx = halfW * Math.sqrt(Math.max(0, 1 - (dy / halfH) ** 2));
				x = cx + (side === "left" ? -1 : 1) * rx;
			} else if (shape === "hexagon") {
				const cut = Math.min(16, halfH * .35);
				const t = Math.abs(y - cy) / Math.max(1, halfH);
				x = side === "left" ? rect.x + cut * t : rect.x + rect.w - cut * t;
			}
			return {
				x,
				y
			};
		};
		const framePort = (rect, side, cross) => {
			if (side === "top" || side === "bottom") {
				const cx = rect.x + rect.w / 2;
				return {
					x: clampValue(cross, cx - rect.w * .48, cx + rect.w * .48),
					y: side === "top" ? rect.y : rect.y + rect.h
				};
			}
			const cy = rect.y + rect.h / 2;
			const y = clampValue(cross, cy - rect.h * .48, cy + rect.h * .48);
			return {
				x: side === "left" ? rect.x : rect.x + rect.w,
				y
			};
		};
		const [entrySide, exitSide] = {
			TB: ["top", "bottom"],
			BT: ["bottom", "top"],
			LR: ["left", "right"],
			RL: ["right", "left"]
		}[direction];
		const frameSide = (id, otherRank, adjacent, center) => {
			const range = frameRankRanges.get(id);
			if (!range) return endpointSide(center, adjacent);
			if (otherRank < range.top) return entrySide;
			if (otherRank > range.bottom) return exitSide;
			return endpointSide(center, adjacent);
		};
		const portRequests = [];
		for (const le of layoutEdges) {
			if (!le.chain) continue;
			const chainStart = le.chain[0];
			const chainEnd = le.chain[le.chain.length - 1];
			const lowFrame = !chainStart.boundary && (le.reversed ? le.toFrame : le.fromFrame);
			const highFrame = !chainEnd.boundary && (le.reversed ? le.fromFrame : le.toFrame);
			const lowId = le.reversed ? le.edge.to : le.edge.from;
			const highId = le.reversed ? le.edge.from : le.edge.to;
			const lowRange = lowFrame ? frameRankRanges.get(lowId) : null;
			const highRange = highFrame ? frameRankRanges.get(highId) : null;
			const rawMids = le.chain.slice(1, -1);
			const lowCenter = lowFrame ? centerOfRect(visualFrames.get(lowId).rect) : {
				x: chainStart.visualRect.x + chainStart.visualRect.w / 2,
				y: chainStart.visualRect.y + chainStart.visualRect.h / 2
			};
			const highCenter = highFrame ? centerOfRect(visualFrames.get(highId).rect) : {
				x: chainEnd.visualRect.x + chainEnd.visualRect.w / 2,
				y: chainEnd.visualRect.y + chainEnd.visualRect.h / 2
			};
			const lowAdjacent0 = rawMids.length ? {
				x: rawMids[0].vx,
				y: rawMids[0].vy
			} : {
				x: chainEnd.vx,
				y: chainEnd.vy
			};
			const highAdjacent0 = rawMids.length ? {
				x: rawMids[rawMids.length - 1].vx,
				y: rawMids[rawMids.length - 1].vy
			} : {
				x: chainStart.vx,
				y: chainStart.vy
			};
			const lowSide = lowFrame ? frameSide(lowId, chainEnd.rank, lowAdjacent0, lowCenter) : endpointSide(lowCenter, lowAdjacent0);
			const highSide = highFrame ? frameSide(highId, chainStart.rank, highAdjacent0, highCenter) : endpointSide(highCenter, highAdjacent0);
			const mids = rawMids.filter((item) => {
				if (lowFrame && (lowSide === entrySide ? item.rank >= lowRange.top : item.rank <= lowRange.bottom)) return false;
				if (highFrame && (highSide === entrySide ? item.rank >= highRange.top : item.rank <= highRange.bottom)) return false;
				return true;
			});
			le.filteredMids = mids;
			const lowAdjacent = mids.length ? {
				x: mids[0].vx,
				y: mids[0].vy
			} : {
				x: chainEnd.vx,
				y: chainEnd.vy
			};
			const highAdjacent = mids.length ? {
				x: mids[mids.length - 1].vx,
				y: mids[mids.length - 1].vy
			} : {
				x: chainStart.vx,
				y: chainStart.vy
			};
			const lowCross = lowSide === "top" || lowSide === "bottom" ? lowAdjacent.x : lowAdjacent.y;
			const highCross = highSide === "top" || highSide === "bottom" ? highAdjacent.x : highAdjacent.y;
			le.lowReq = {
				le,
				role: "low",
				id: lowId,
				isFrame: lowFrame,
				side: lowSide,
				cross: lowCross,
				item: lowFrame ? null : chainStart,
				rect: lowFrame ? visualFrames.get(lowId).rect : null,
				center: lowCenter,
				edgeSeq: le.edge.seq
			};
			le.highReq = {
				le,
				role: "high",
				id: highId,
				isFrame: highFrame,
				side: highSide,
				cross: highCross,
				item: highFrame ? null : chainEnd,
				rect: highFrame ? visualFrames.get(highId).rect : null,
				center: highCenter,
				edgeSeq: le.edge.seq
			};
			portRequests.push(le.lowReq, le.highReq);
		}
		const portGroups = /* @__PURE__ */ new Map();
		for (const request of portRequests) {
			const key = `${request.isFrame ? "F" : "N"}:${request.id}:${request.side}`;
			if (!portGroups.has(key)) portGroups.set(key, []);
			portGroups.get(key).push(request);
		}
		for (const group of portGroups.values()) {
			group.sort((a, b) => a.cross - b.cross || a.edgeSeq - b.edgeSeq || (a.role === "low" ? -1 : 1));
			const count = group.length;
			const first = group[0];
			const sideLength = first.isFrame ? first.side === "top" || first.side === "bottom" ? first.rect.w : first.rect.h : first.side === "top" || first.side === "bottom" ? first.item.visualRect.w : first.item.visualRect.h;
			const centerCross = first.side === "top" || first.side === "bottom" ? first.center.x : first.center.y;
			const span = count === 1 ? 0 : Math.min(sideLength * .96, ER_PORT_SPACING * (count - 1));
			group.forEach((request, index) => {
				const cross = count === 1 ? centerCross : centerCross - span / 2 + span * index / (count - 1);
				if (request.item?.boundary) {
					const side = request.side === entrySide ? exitSide : entrySide;
					request.port = framePort(request.item.cluster.visualRect, side, cross);
				} else request.port = request.isFrame ? framePort(request.rect, request.side, cross) : nodePort(request.item, request.side, cross);
			});
		}
		const buildSegments = (points) => {
			const segments = [];
			for (let i = 0; i < points.length - 1; i += 1) {
				const p0 = points[i];
				const p1 = points[i + 1];
				if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < .01) continue;
				const axis = isLR ? "x" : "y";
				const delta = (p1[axis] - p0[axis]) / 6;
				const c1 = {
					...p0,
					[axis]: p0[axis] + delta
				};
				const c2 = {
					...p1,
					[axis]: p1[axis] - delta
				};
				segments.push({
					p0,
					p1,
					c1,
					c2
				});
			}
			return segments;
		};
		const stubOf = ({ port, side, item }) => {
			const span = item ? isLR ? item.visualRect.w : item.visualRect.h : 0;
			const len = ER_STUB + (item ? (rankHeight(item.rank) - span) / 2 : 0);
			return {
				x: port.x + (side === "right" ? len : side === "left" ? -len : 0),
				y: port.y + (side === "bottom" ? len : side === "top" ? -len : 0)
			};
		};
		const straight = (p0, p1) => ({
			p0,
			p1,
			c1: {
				x: p0.x + (p1.x - p0.x) / 3,
				y: p0.y + (p1.y - p0.y) / 3
			},
			c2: {
				x: p0.x + (p1.x - p0.x) * 2 / 3,
				y: p0.y + (p1.y - p0.y) * 2 / 3
			}
		});
		for (const le of layoutEdges) {
			if (!le.chain || !le.lowReq) continue;
			const mids = le.filteredMids.flatMap((item) => {
				const p = {
					x: item.vx,
					y: item.vy
				};
				if (!rankReal(item.rank)) return [p];
				const axis = isLR ? "x" : "y";
				const half = (rankHeight(item.rank) / 2 + ER_STUB) * (direction === "RL" || direction === "BT" ? -1 : 1);
				return [{
					...p,
					[axis]: p[axis] - half
				}, {
					...p,
					[axis]: p[axis] + half
				}];
			});
			const lowStub = stubOf(le.lowReq);
			const highStub = stubOf(le.highReq);
			const segments = [
				straight(le.lowReq.port, lowStub),
				...buildSegments([
					lowStub,
					...mids,
					highStub
				]),
				straight(highStub, le.highReq.port)
			];
			le.start = le.reversed ? le.highReq.port : le.lowReq.port;
			le.end = le.reversed ? le.lowReq.port : le.highReq.port;
			le.segments = le.reversed ? segments.reverse().map(({ p0, p1, c1, c2 }) => ({
				p0: p1,
				p1: p0,
				c1: c2,
				c2: c1
			})) : segments;
		}
		selfResults = [];
		for (const item of realItems) for (const { edge, labelLines, labelW, labelH, extent, halfSpan } of item.loopPlans) {
			const rect = item.visualRect;
			const pos = (out, along) => isLR ? {
				x: rect.x + rect.w / 2 + along,
				y: direction === "RL" ? rect.y - out : rect.y + rect.h + out
			} : {
				x: rect.x + rect.w + out,
				y: rect.y + rect.h / 2 + along
			};
			const start = pos(0, -halfSpan), end = pos(0, halfSpan);
			const r = 6, k = r * .4477152502;
			const a = pos(extent - r, -halfSpan), b = pos(extent, -halfSpan + r);
			const c = pos(extent, halfSpan - r), d = pos(extent - r, halfSpan);
			const segments = [
				straight(start, a),
				{
					p0: a,
					c1: pos(extent - k, -halfSpan),
					c2: pos(extent, -halfSpan + k),
					p1: b
				},
				straight(b, c),
				{
					p0: c,
					c1: pos(extent, halfSpan - k),
					c2: pos(extent - k, halfSpan),
					p1: d
				},
				straight(d, end)
			];
			const { x, y } = pos(extent, 0), w = isLR ? labelH : labelW, h = isLR ? labelW : labelH;
			const labelRect = labelLines.length ? {
				x: x - w / 2,
				y: y - h / 2,
				w,
				h
			} : null;
			selfResults.push({
				edge,
				item,
				start,
				end,
				segments,
				labelRect,
				labelLines
			});
		}
		const labelEdgeMap = /* @__PURE__ */ new Map();
		for (const le of layoutEdges) {
			const item = le.chain ? le.chain.find((part) => part.kind === "label") : null;
			if (item) labelEdgeMap.set(item, le);
		}
		const pointOnSegment = (segment, t) => {
			const u = 1 - t;
			return {
				x: u * u * u * segment.p0.x + 3 * u * u * t * segment.c1.x + 3 * u * t * t * segment.c2.x + t * t * t * segment.p1.x,
				y: u * u * u * segment.p0.y + 3 * u * u * t * segment.c1.y + 3 * u * t * t * segment.c2.y + t * t * t * segment.p1.y
			};
		};
		const allSegments = [];
		for (const le of layoutEdges) if (le.segments && le.segments.length) allSegments.push({
			le,
			segments: le.segments
		});
		for (const loop of selfResults) allSegments.push({
			loop,
			segments: loop.segments
		});
		const labelFits = (rect, item, ownLe) => {
			for (const node of realItems) if (boxesOverlap(rect, node.visualRect, 2)) return false;
			for (const other of labelItems) if (other !== item && boxesOverlap(rect, other.visualRect, 2)) return false;
			for (const loop of selfResults) if (loop.labelRect && boxesOverlap(rect, loop.labelRect, 2)) return false;
			for (const frame of visualFrames.values()) if (frame.titleRect && boxesOverlap(rect, frame.titleRect, 2)) return false;
			for (const entry of allSegments) {
				if (entry.le === ownLe) continue;
				for (const segment of entry.segments) for (let step = 0; step <= 48; step += 1) {
					const point = pointOnSegment(segment, step / 48);
					if (point.x > rect.x + .5 && point.x < rect.x + rect.w - .5 && point.y > rect.y + .5 && point.y < rect.y + rect.h - .5) return false;
				}
			}
			return true;
		};
		if (!ortho) {
			const labelOrder = [...labelItems].sort((a, b) => a.edge.seq - b.edge.seq);
			for (const item of labelOrder) {
				const le = labelEdgeMap.get(item);
				if (!le || !le.segments || !le.segments.length) continue;
				const original = item.visualRect;
				if (labelFits(original, item, le)) continue;
				const width = original.w;
				const height = original.h;
				const candidates = [];
				for (const segment of le.segments) for (let step = 6; step <= 44; step += 1) {
					const point = pointOnSegment(segment, step / 50);
					candidates.push({
						x: point.x - width / 2,
						y: point.y - height / 2,
						w: width,
						h: height
					});
				}
				let best = null;
				let bestDistance = Infinity;
				for (const candidate of candidates) {
					if (!labelFits(candidate, item, le)) continue;
					const distance = Math.hypot(candidate.x - original.x, candidate.y - original.y);
					if (distance < bestDistance) {
						best = candidate;
						bestDistance = distance;
					}
				}
				if (best) {
					item.visualRect = best;
					item.vx = best.x + width / 2;
					item.vy = best.y + height / 2;
				}
			}
		}
	}
	const visualBoxes = [];
	for (const item of realItems) visualBoxes.push(item.visualRect);
	for (const item of labelItems) visualBoxes.push(item.visualRect);
	for (const cluster of clusters.values()) {
		if (cluster.visualRect) visualBoxes.push(cluster.visualRect);
		if (cluster.visualTitleRect) visualBoxes.push(cluster.visualTitleRect);
	}
	for (const le of layoutEdges) {
		if (!le.segments) continue;
		for (const seg of le.segments) {
			visualBoxes.push({
				x: seg.p0.x,
				y: seg.p0.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.p1.x,
				y: seg.p1.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.c1.x,
				y: seg.c1.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.c2.x,
				y: seg.c2.y,
				w: 0,
				h: 0
			});
		}
	}
	for (const loop of selfResults) {
		for (const seg of loop.segments) {
			visualBoxes.push({
				x: seg.p0.x,
				y: seg.p0.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.p1.x,
				y: seg.p1.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.c1.x,
				y: seg.c1.y,
				w: 0,
				h: 0
			});
			visualBoxes.push({
				x: seg.c2.x,
				y: seg.c2.y,
				w: 0,
				h: 0
			});
		}
		if (loop.labelRect) visualBoxes.push(loop.labelRect);
	}
	const minX = Math.min(...visualBoxes.map((box) => box.x));
	const minY = Math.min(...visualBoxes.map((box) => box.y));
	const maxX = Math.max(...visualBoxes.map((box) => box.x + box.w));
	const maxY = Math.max(...visualBoxes.map((box) => box.y + box.h));
	const margin = MARGIN + (retry?.gutter || 0);
	const offsetX = margin - minX;
	const offsetY = margin - minY;
	const width = Math.ceil(maxX - minX + margin * 2);
	const height = Math.ceil(maxY - minY + margin * 2);
	const movePoint = (point) => ({
		x: point.x + offsetX,
		y: point.y + offsetY
	});
	const moveRect = (rect) => ({
		x: rect.x + offsetX,
		y: rect.y + offsetY,
		w: rect.w,
		h: rect.h
	});
	for (const item of realItems) {
		item.visualRect = moveRect(item.visualRect);
		const anchor = movePoint({
			x: item.vx,
			y: item.vy
		});
		item.vx = anchor.x;
		item.vy = anchor.y;
	}
	for (const item of labelItems) {
		item.visualRect = moveRect(item.visualRect);
		const anchor = movePoint({
			x: item.vx,
			y: item.vy
		});
		item.vx = anchor.x;
		item.vy = anchor.y;
	}
	for (const item of dummyItems) {
		if (item.kind === "label") continue;
		const anchor = movePoint({
			x: item.vx,
			y: item.vy
		});
		item.vx = anchor.x;
		item.vy = anchor.y;
	}
	for (const cluster of clusters.values()) {
		if (cluster.visualRect) cluster.visualRect = moveRect(cluster.visualRect);
		if (cluster.visualTitleRect) cluster.visualTitleRect = moveRect(cluster.visualTitleRect);
	}
	for (const le of layoutEdges) {
		le.start = le.start ? movePoint(le.start) : null;
		le.end = le.end ? movePoint(le.end) : null;
		le.segments = le.segments.map((seg) => ({
			p0: movePoint(seg.p0),
			p1: movePoint(seg.p1),
			c1: movePoint(seg.c1),
			c2: movePoint(seg.c2),
			...seg.kind === void 0 ? {} : { kind: seg.kind }
		}));
	}
	for (const loop of selfResults) {
		loop.start = movePoint(loop.start);
		loop.end = movePoint(loop.end);
		loop.segments = loop.segments.map((seg) => ({
			p0: movePoint(seg.p0),
			p1: movePoint(seg.p1),
			c1: movePoint(seg.c1),
			c2: movePoint(seg.c2),
			...seg.kind === void 0 ? {} : { kind: seg.kind }
		}));
		if (loop.labelRect) loop.labelRect = moveRect(loop.labelRect);
	}
	const nodes = realItems.filter((item) => !item.boundary).map((item) => {
		const text = labelBlock(item, item.visualRect);
		return {
			id: item.node.id,
			kind: item.node.kind,
			shape: item.node.shape,
			direction,
			class: item.node.class,
			label: item.node.label,
			lines: item.titleLines,
			descLines: item.descLines,
			er: item.er,
			parent: item.parent,
			x: item.visualRect.x,
			y: item.visualRect.y,
			w: item.visualRect.w,
			h: item.visualRect.h,
			titleY: text.titleY,
			descY: text.descY
		};
	});
	const labels = labelItems.map((item) => ({
		id: item.id,
		edge: item.edge.seq,
		lines: item.labelLines,
		x: item.visualRect.x,
		y: item.visualRect.y,
		w: item.visualRect.w,
		h: item.visualRect.h
	}));
	for (const loop of selfResults) {
		if (!loop.labelRect) continue;
		labels.push({
			id: `@@self:${loop.edge.seq}`,
			edge: loop.edge.seq,
			lines: loop.labelLines,
			x: loop.labelRect.x,
			y: loop.labelRect.y,
			w: loop.labelRect.w,
			h: loop.labelRect.h
		});
	}
	const frames = [...clusters.values()].filter((cluster) => cluster.visualRect).map((cluster) => ({
		id: cluster.id,
		title: cluster.title,
		class: cluster.class,
		kind: cluster.model.kind,
		parent: cluster.model.parent || null,
		lines: cluster.titleLines,
		descLines: cluster.descLines,
		x: cluster.visualRect.x,
		y: cluster.visualRect.y,
		w: cluster.visualRect.w,
		h: cluster.visualRect.h,
		titleRect: cluster.visualTitleRect
	}));
	const edges = [];
	for (const le of layoutEdges) {
		const labelItem = le.chain.find((item) => item.kind === "label");
		edges.push({
			id: le.edge.seq,
			from: le.edge.from,
			to: le.edge.to,
			fromFrame: le.fromFrame,
			toFrame: le.toFrame,
			label: le.edge.label,
			reversed: le.reversed,
			style: le.edge.style,
			startArrow: le.edge.startArrow,
			endArrow: le.edge.endArrow,
			startMark: le.edge.startMark,
			endMark: le.edge.endMark,
			animated: le.edge.anim?.animate,
			startCard: le.edge.startCard || null,
			endCard: le.edge.endCard || null,
			start: le.start,
			end: le.end,
			segments: le.segments,
			labelRect: labelItem ? labelItem.visualRect : null,
			labelLines: labelItem ? labelItem.labelLines : [],
			self: false
		});
	}
	for (const loop of selfResults) edges.push({
		id: loop.edge.seq,
		from: loop.edge.from,
		to: loop.edge.to,
		fromFrame: false,
		toFrame: false,
		label: loop.edge.label,
		style: loop.edge.style,
		startArrow: loop.edge.startArrow,
		endArrow: loop.edge.endArrow,
		startMark: loop.edge.startMark,
		endMark: loop.edge.endMark,
		animated: loop.edge.anim?.animate,
		startCard: null,
		endCard: null,
		start: loop.start,
		end: loop.end,
		segments: loop.segments,
		labelRect: loop.labelRect,
		labelLines: loop.labelLines,
		self: true
	});
	return {
		type: model.type,
		direction,
		width,
		height,
		nodes,
		labels,
		frames,
		edges,
		ranks: [...rankItems.entries()].sort((a, b) => a[0] - b[0]).map(([r, items]) => ({
			rank: r,
			items: items.filter((item) => !item.boundary).map((item) => item.id)
		})),
		warnings,
		model
	};
}
export { graph_layout_exports, layoutGraph };
