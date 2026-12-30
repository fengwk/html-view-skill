import { fail, emitError } from '../shared/output.mjs';
import { paperChoices } from '../shared/page-metrics.mjs';
import { THEME_USAGE } from '../shared/theme-options.mjs';
import { DOC_WIDTH_HELP, DOC_WIDTH_USAGE, GRID_HELP } from '../shared/doc-layout.mjs';

// 中文说明和用法只登记公开路由；模块在命中命令时才加载。
const routes = new Map([
  ['doc new', ['新建阅读文档骨架', `<file> --type <type> --title <标题> ${DOC_WIDTH_USAGE} ${THEME_USAGE} [--lang <lang>] [--force]`]],
  ['doc build', ['从 Markdown 生成或更新阅读文档', `<source.md> --out <file> [--type <type>] ${DOC_WIDTH_USAGE} ${THEME_USAGE} [--lang <lang>] [--force]`]],
  ['data init', ['创建可运行的虚构数据包', '<dir> [--force]']],
  ['data validate', ['检查数据包、口径和图表，不写文件', '<report.json>']],
  ['data build', ['从数据包生成可核对的报表', `<report.json> --out <file> ${THEME_USAGE} [--lang <lang>] [--force]`]],
  ['ui new', ['创建界面稿骨架', '<file> --title <标题> --device mobile|desktop|responsive --screens <列表> [--fidelity wireframe|mockup] [--brand <色值>] [--scheme light|dark] [--radius <值>] [--density compact|regular] [--lang <lang>] [--force]']],
  ['audit', ['静态审计产物源码', '<file>']],
  ['diff', ['比较两个同类产物的章节、视图或屏幕', '<old> <new>']],
  ['style', ['原位更新 htmlview 产物的主题或外壳；`--list` 列出主题', `<file> ${THEME_USAGE} ${DOC_WIDTH_USAGE} [--lang <lang>] [界面稿设计参数] | --list`]],
  ['check', ['在桌面、手机、导出和打印视口检查一个本地 HTML', `<file> [--paper ${paperChoices}]`]],
  ['shot', ['1× 自查截图（首屏、每张图或指定元素，不作交付图）', '<file> [--mode screen|export] [--select <css>]… [--section <id>]… [--out <dir>]']],
  ['export', ['导出交付级 PDF 或 2×/3× 高清 PNG（长图或 --select 单图）', `<file> --format pdf|png [--device desktop|mobile] [--select <css>] [--bare] [--paper ${paperChoices}] [--out <path>]`]],
  ['embed', ['将本地图片与代码文件内嵌到 HTML', '<file>']],
  ['read', ['读取本地 HTML 的 Markdown 或标题大纲', '<file> [--outline | --section <id>] [--out <file>]']],
  ['viz render', ['把图形声明渲染为独立 SVG 或 HTML', `<source> --out <file.svg|file.html> ${THEME_USAGE} [--width <px>] [--lang <lang>] [--force]`]],
  ['viz schema', ['读取图表 JSON Schema；指定图型时同时显示该图型的契约', '[<chart>]']],
  ['viz palette', ['读取主题色角色、结构图配色和手绘 SVG 骨架', THEME_USAGE]],
  ['viz measure', ['估算图内文字宽度与换行', '<text>… [--size <px>] [--weight <n>] [--max-width <px>]']],
]);
const artifactGroups = new Set(['doc', 'data', 'ui']);
const maintenance = new Set(['audit', 'diff', 'style']);
const groups = new Set([...artifactGroups, 'viz']);
const exits = '退出码：0 成功，1 检查有失败项，2 用法或输入错误，3 环境错误，4 内部错误。';

function showHelp(group = null) {
  const entries = [...routes.entries()].filter(([key]) => !group || key === group || key.startsWith(`${group} `));
  const lines = entries.flatMap(([key, [desc, usage]]) => [`  htmlview ${key} ${usage}`, `    ${desc}`]);
  if (group === 'doc' || group?.startsWith('doc ') || group === 'style') lines.push(`    ${DOC_WIDTH_HELP}`);
  if (group === 'doc' || group === 'doc build') lines.push(`    Markdown ${GRID_HELP}`);
  if (group === 'style') lines.push(
    '    普通 HTML 不支持直接换主题。要保留输入文件，请先在同目录复制一份再操作。',
    '    界面稿设计参数与 ui new 相同，不接受 --theme 或 --theme-file；单图页从内嵌声明重绘。',
  );
  if (group === 'shot') lines.push(
    '    默认 1× 截图仅供自查排版，不作为外部交付图；需要 2×/3× 高清图请用 htmlview export --format png [--select <css>]。',
  );
  if (group === 'export') lines.push(
    "    png 默认 desktop 2×（--device mobile 为 3×）；批量导出高清图用 --select 'figure'（固定 desktop 2×），嵌入外部文档去图题/来源加 --bare，宽图选 SVG 用 --select '.viz-body svg'。",
  );
  if (group === 'doc' || group === 'doc new') lines.push('    文档类型见 references/artifacts/doc.md；tech-spec 以 Markdown 为源，用 doc build。');
  process.stdout.write(`htmlview · 离线 HTML 文档、数据报表、界面稿与图形\n\n${lines.join('\n')}\n\n${exits}\n`);
}

export async function main(input) {
  try {
    const [group, ...rest] = input;
    if (!group || group === '--help' || group === '-h') return showHelp();
    const grouped = groups.has(group);
    const route = grouped && rest.length && !['--help', '-h'].includes(rest[0]) ? `${group} ${rest[0]}` : group;
    const args = grouped && route !== group ? rest.slice(1) : rest;
    const sentinel = args.indexOf('--');
    const options = sentinel < 0 ? args : args.slice(0, sentinel);
    if (grouped && route === group && !args.length) return showHelp(group);
    if (options.some(value => value === '--help' || value === '-h') && (routes.has(route) || groups.has(route))) return showHelp(route);
    if (!routes.has(route)) fail('USAGE', `未知命令：${route}`, { next: '运行 htmlview --help 查看命令。' });
    if (artifactGroups.has(group)) {
      const { commands } = await import(`../artifacts/${group}/index.mjs`);
      const handler = commands[rest[0]] ?? commands[group]?.[rest[0]];
      return await handler(args);
    }
    if (maintenance.has(group)) {
      const { [group]: run } = await import('../commands/maintenance.mjs');
      return await run(args);
    }
    const { run } = await import(`../tools/${route.replace(' ', '-')}.mjs`);
    return await run(args);
  } catch (error) {
    emitError(error);
  }
}
