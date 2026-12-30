# Changelog

## 0.5.4

### Fixed

- **Graph routing:** Retry congested routes on small diagrams to separate parallel edges and arrowheads, keep return labels off other lines, and prevent unrelated nodes from appearing inside flowchart and state frames. Prefer alternatives with fewer crossings and bends when they resolve the same conflicts.
- **Labels and self-loops:** Keep class and requirement labels clear of adjacent paths. Give fixed-size symbols more caption positions and keep ordinary edges clear of their self-loop legs.
- **ER diagrams:** Give recursive relationships separate ports, labels and cardinality markers. Reserve space for long links across intermediate rows, use the correct frame side in reversed directions, and retain relationships between a frame and its own entities.

## 0.5.3

### Fixed

- **Block diagrams:** Dense Mermaid `block` grids now widen congested gaps and retry routing instead of rejecting valid connections based on edge order.
- **Self-loops:** Reserve space for nested loops and their labels, pair their ports from the outside in, and keep other edges clear of loop arrowheads. Closed subgraphs retain their self-loops when placed beside standalone nodes.
- **Routes and labels:** Keep labels attached to their own paths after rerouting, reduce overlaps with adjacent lines and arrowheads, and redraw line jumps at the updated crossings. Flowchart and state diagram paths and their labels now share a `data-kc-edge` identifier.

### Performance

- Index segments and obstacles during route search to reduce repeated collision checks on dense diagrams.

## 0.5.2

### Fixed

- **Large non-projected graphs & collinear repair**: Fixed `repairRoutes` skipping collinear separation when `nodes.size > 30` and forward projection is disabled (large `stateDiagram-v2`, `agentflow`, `usecase-beta`, subgraphs with frame edges, and short-stub back-edges), kept `strictClear` ahead of relaxed capped detours, and added crossing penalties for repaired back-edges.
- **Symmetric diamond/choice flank collinearity**: Staggered same-heading non-flow side stubs at the end of `assignLanes` after stub extensions settle, eliminating symmetric `±dy` diamond/choice collinear runs across flowcharts and `stateDiagram-v2` without interfering with already-extended sibling lanes.
- **Diamond port bounds & bidirectional clearance**: Fixed `placeSide` `crowded` and `clashes` packing on asymmetric narrowed diamond flank windows (`[-0.2h, +0.2h]`), and extended `portGuard` to guard `fromPort` against incoming arrowheads and `startArrow` markers.
- **Subgraph, self-loop & fixed-glyph guards**: Fixed `outerClear` to read `frameRankRanges` (avoiding sibling subgraph frames) and skip fixed-glyph shapes (`fork`, `cross-circ`, `sm-circ`) with external labels; guarded side-stub extension against `LR`/`RL` right-flank self-loops; fixed `spansRealRank` when foreign subgraphs span intermediate ranks; enabled cross-cluster adjacent single-port centering; and prevented `lowerGapTargets` fan-in grouping from splitting same-source siblings into self-crossings.
- **Label placement on rounded corners**: Restricted `placeGraphLabels` candidate placement to axis-aligned straight runs whenever present so labels never snap onto 90° corner or jump arc chords while still checking full curve collisions.

## 0.5.1

### Fixed

- **Flowchart routing & port geometry**: Eliminated arrowhead collisions across multi-in diamonds, mixed labelled/unlabelled fan-in targets, retry loops, and repaired hooks by enforcing adjacent-slope port separation on diamonds, heading-monotonic non-flow side port ordering, and universal `portGuard` spacing during orthogonal route repair.
- **Native lateral L-exits & straight alignment**: Replaced post-hoc sharp corner elbow patching with native rounded lateral exits in `graph-layout.js` for box-flank shapes (excluding non-box glyphs, self-loop sides, and overlapping straight targets), fixed ping-pong straightening on two-lane flow-to-flow routes, and removed the 32 px single-port centering cliff.
- **Decision balance, fan-in grouping & retry back-edges**: Fixed adjacent-rank unlabelled decision balancing (`spansRealRank`), generalized retry back-edges to multi-step cycles while eliminating phantom tracks on single outer return corridors, grouped adjacent-rank fan-in tracks into the lower gap for crossing-free ordering, and added vertical-leg overlap penalties in `orderTracks` to resolve cross-layer collinearity natively without retreats.
- **Large-graph consistency & performance**: Removed the 30-node overlap routing cliff with consistent staged bounded separation and AABB segment indexing inside orthogonal shortest-path search, improving both geometry quality and render speed on dense 30–100+ node graphs.
- **Label placement**: Penalized corner overhang in `placeGraphLabels` so edge labels stay inside straight runs rather than extending past 90° turns.

## 0.5.0

### Added

- Line charts accept `"interaction": ["crosshair"]`. Anywhere in the plot, the pointer snaps to the nearest category: a vertical guide marks it, a horizontal guide marks the closest line, and the tooltip lists every visible series, with `—` for missing values. Series hidden through `legend` are skipped. Arrow keys, Home and End move between categories, and Escape dismisses the tooltip. `crosshair` replaces `inspect` and cannot be combined with it.
- `attach(svg, spec, options?)` accepts the `lang` and `theme` the chart was rendered with. Without them, tooltips keep following the document language and the page's `--viz-*` variables.

### Changed

- All tooltips share one layout: a heading, then a color swatch, name and value per row, in the chart's font. They follow the pointer, flip at the viewport edge, and close when the page scrolls.
- Tooltips on Sankey and network links name both ends. Sankey nodes also show their total, which adds `data-kc-value` to node marks. Pointing at a label shows the mark it describes, and text that only repeats itself no longer opens a tooltip.
- While `inspect` or `crosshair` is attached, the SVG `<title>` moves to `aria-label`, so the browser no longer shows a second tooltip. The disposer restores it.

## 0.4.0

### Breaking

- Removed `render().table` from all chart rendering entry points. `render()` returns `{ svg, scene, diagnostics }`. Hosts that need to display data details should render them from `spec.data`.

## 0.3.0

KChart is a rendering layer: it returns SVG and the data behind it, and the host page owns the DOM.

### Breaking

- Removed the page runtime (`src/runtime.js`) and `runtimeSource()`. The offline classic script exposes the rendering calls only; `mount`, `mountClones`, `ready` and `relayout` are gone. Page mounting (figure, title, source line, data table, resize, print) is the host's job.
- Removed the top-level `browserSource()`, the top-level `dataTable()`, `renderer.dataTable` and the page API's `dataTable`. Read the table from `render().table`, and generate an offline classic script with `createRenderer({ specs })` or `createRenderer({ sources })` and its `bundleSource()`, which is now the only bundling entry.

### Changed

- Async and Node `render()` now resolve to `{ svg, scene, table, diagnostics }`. `table` is the chart's rows already labelled and formatted for `lang`, and is `null` when the chart did not draw or its data is not tabular.

### Added

- The asynchronous entry adds `attach(svg, spec)`. It loads `src/interaction.js` on demand and wires the spec's `interaction` actions onto an SVG the host already placed, resolving to a disposer.

## 0.2.3

- No runtime changes. This release verifies the npm Trusted Publishing workflow.

## 0.2.2

- Reserve room above the top radar axis label so it stays inside the SVG even without an outer frame.

## 0.2.1

- Leave at least 3 px between solid bars in the same horizontal group, keeping each value label centered on its bar.
- Bring solid column groups closer together when the plot has spare width, while leaving room for category and value labels. Plots without spare width, stacked charts, and annotated column charts keep their existing spacing.

## 0.2.0

This release adds an opt-in compact embedding mode, one-page overview boards, native ZenUML rendering and clearer diagnostics. Apart from boards, frameless titles and the layout fixes listed below, diagrams render as in 0.1.1.

### Compact embedding

- `diagram()` and the Mermaid facade accept opt-in `compact: true` for diagrams placed inline with text. The layout is capped at 720px, the SVG is cropped to the drawing and left-aligned instead of centered, and text uses 12–14px, so output is the same for every host width of 720px or more.
- Structure diagrams keep their natural size instead of spreading to fill the host width. Mermaid charts (pie, XY, quadrant, radar, Sankey, treemap, Venn, Gantt, Wardley, Cynefin) are sized from their data; a single-leaf treemap is a small tile.
- Without an outer frame (`frame: false`), a compact diagram shows its title once, as a left-aligned heading above the drawing.
- Without a frame and without `compact`, the host shows the title. Every diagram returns it as `scene.heading` and leaves it out of the drawing; before, titled Gantt, timeline, journey, packet, Git, quadrant, pie, XY and radar diagrams also drew it, so pages that captioned the figure showed it twice. Axis names on Mermaid XY charts stay in the drawing.

### Boards

- Native `blocks` draws one-page overview boards. New `card` (a title plus description lines), `note`, `legend` and `grid N` lines join `row`, `col` and `box`. Braces at the end of a `box` or `card` line take a style word (`accent`, `new`, `info`, `ok`, `warn`, `danger`, `ext`), `db`, a `#01` badge, an `@id` reference or a `"tag"`. Relations `->`, `=>` (main flow) and `~>` (dashed) connect groups and cards by `@id` or exact title.
- Limits rise to 8 nesting levels, 400 groups and cards, 1,000 capability items and 200 relations. Larger boards still render, scroll inside the figure and warn once with `LARGE_DIAGRAM`.
- Breaking for `blocks` sources: an indented item line that starts with `card `, `note ` or `grid N`, or is exactly `legend`, is now a structure line. Groups are neutral dashed frames instead of cycling the series colors; plain cards and capability items are borderless tiles; styled cards are outlined in the style's theme color.
- Mermaid `block` and native `blocks` share one router. Relations run orthogonally around cards, group borders and titles, and leave each side through ports ordered by destination. Gaps widen to fit relations and labels, but rows, columns and spans stay as written. Mermaid `block` groups are dashed frames with the title at the top left.
- Styles used together on one board stay distinguishable in every built-in theme. `accent` follows the chart accent (`tones[1]`); if the board also uses a status color too close to it, `accent` is drawn in ink.

### Mermaid compatibility

- Render the ZenUML examples from Mermaid 12.3.0 as native KChart sequence diagrams, including participant annotations, aliases, nested calls and activations, replies, creation, comments, and fragments. No runtime plugin is required.
- Mermaid `radar-beta` supports 1–24 axes with measured label spacing and hints for degenerate or scrolling charts. Native radar remains limited to 3–6 dimensions. Mermaid `info` displays the current KChart package version.
- Header near misses suggest the supported keyword (for example `eventmodeling` for `eventmodeling-beta`), and Gantt reports tasks accidentally combined on one line.
- Block, railroad, Wardley, and ZenUML diagnostics give localized, specific fixes, including examples of valid syntax.

### Layout fixes

- Flowcharts with subgraphs stack their stages on a shared axis. Edges leave and enter nodes without hooking around the endpoint, with fewer jogs and crossings.
- Class member text keeps clear of compartment dividers. C4 relationship captions stay off boundary borders, and a caption moved aside never has a leader line crossing a card or title.
- Git commit captions prefer breaking at spaces and punctuation. Bilateral mindmaps move branches between sides only when that strictly improves the balance.
- Sankey labels lose their halo, and CJK quadrant y-axis labels stand upright. The fallback text measurer counts fullwidth forms as fullwidth glyphs.
- A map given by name alone (`"map": "world"`) is rejected with the accepted shapes in the message: `{"asset": "world"}`, `{"asset": "us-states"}` or an external GeoJSON with `idProperty`.
- A geo-scatter map without a value field lists its places by name directly below the map, instead of leaving room for a size legend and marking every place "no value".

## 0.1.1

- Center the title and payload together both horizontally and vertically inside Event Modeling frames. Keep the payload rows left-aligned within that block.
- Draw Venn labels directly on the set and intersection fills, without label backplates or halos. Keep text clear of ring outlines and move labels below the diagram only when they cannot fit.
- Keep lines and points above columns in combo charts and Mermaid XY charts. Add a thin outline only where a line overlaps a low-contrast column.
- Raise warning-label contrast in the Cloud Music theme.
- Report an invalid top-level chart `id` once, while continuing to support row identifiers through `encode.id`.

## 0.1.0

- First npm release with an asynchronous browser/Node ESM API, on-demand chart and diagram families, and separately loaded built-in maps.
- Added Mermaid 12.3.0 core compatibility, verified on 525 examples at 800 px and 360 px with geometry checks. Each core diagram's canonical name is the keyword Mermaid 12.3.0 parses, such as `architecture-beta`; other accepted spellings are aliases. The external ZenUML plugin is not supported.
- Added the Mermaid-style `initialize`, `render`, `parse`, and `detectType` facade, as named exports and as a default export like Mermaid's own. Mermaid settings are checked like the diagram's front-matter config, which overrides them: supported settings such as `c4.c4ShapeInRow` apply, runtime settings such as `startOnLoad` pass silently, and the rest, such as `themeVariables` or the theme name `dark`, produce one `IGNORED_CONFIG` warning. Diagram diagnostics distinguish blocking errors from non-blocking warnings.
- Added theme-based style colors, safe links without callback execution, and support for host-registered Iconify icon sets.
- Exposed the synchronous Node API at `@fengwk/kchart/node`; all three entry points ship TypeScript declarations.
