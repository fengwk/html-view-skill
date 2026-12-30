import { decodeEntities } from './html-util.mjs';
import { findElement } from './dom.mjs';

// 文档宽度和网格互不推断；article/single 仍只决定导航结构。
export const DOC_WIDTH_USAGE = '[--width <百分比|像素>]';
export const DEFAULT_DOC_WIDTH = '800px';
export const DOC_WIDTH_HELP = `文档 --width：页面占窗口的整数百分比（1–100%，如 100%），或主栏像素上限（整数，至少 320px）。新建默认 ${DEFAULT_DOC_WIDTH}，更新时沿用原值。`;
export function validDocWidth(value) {
  const match = /^([1-9]\d*)(%|px)$/.exec(value);
  if (!match) return false;
  const n = Number(match[1]);
  return match[2] === '%' ? n <= 100 : Number.isSafeInteger(n) && n >= 320;
}

const columns = new Map([['2', 2], ['3', 3], ['1:2', 2], ['2:1', 2]]);
export const gridSize = cols => columns.get(cols);
export const GRID_HELP = `用 :::grid ${[...columns.keys()].join('、')} 中的一种分栏，每格一个块，最后单独一行写 :::。`;

const hasClass = (el, name) => decodeEntities(el.attrs.class ?? '').split(/\s+/).includes(name);
const isGrid = el => el.attrs['data-cols'] != null && hasClass(el, 'grid');

// 审计和 read 使用同一份结构判断。纯卡片集合按每行容量换行，不把它强行转成一行 Markdown。
export function inspectGrid(el) {
  if (!isGrid(el)) return null;
  const cols = decodeEntities(el.attrs['data-cols']);
  const cells = el.children.filter(child => child.type === 'element');
  const count = gridSize(cols);
  if (!count) return { error: `未知网格分栏：${cols}` };
  if (el.children.some(n => n.type === 'text' && n.text.trim())) return { error: '网格内有未包裹的文字' };
  if (cells.some(n => findElement(n, isGrid))) return { error: '网格不能嵌套' };
  if (cells.some(n => /^h[1-6]$/.test(n.name))) return { error: '章节标题应放在网格外' };
  if (cells.length !== count) {
    if ((cols === '2' || cols === '3') && cells.length && cells.every(n => hasClass(n, 'card'))) return null;
    return { error: `网格 ${cols} 应有 ${count} 格，实际有 ${cells.length} 格` };
  }
  return { cols, cells };
}
