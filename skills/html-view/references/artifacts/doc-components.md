# 文档组件

编写或审查阅读文档中的结构、图形、评论和组件时读取本 reference。组件只在比连续文字更清楚时使用。

## 基本结构

- 使用语义化标题、段落、有序/无序列表和表格。表格用于字段对照、决策项和少量精确数据，不用空格手工排版。
- 需要突出结论时用文首摘要；`plan`、`report`、`one-pager` 的骨架已带这一块。只有能帮助读者扫读时，才给章节加一句 `<p class="lead">`。普通说明文档按读者任务排序，不套用看板式结构。
- 手写 HTML 提示条用 `<div class="note" data-k="warn"><b class="note-k">注意</b><div>写明条件与影响。</div></div>`。`data-k` 按语义取 `accent`、`ok`、`info`、`warn`、`danger`、`new` 或 `neutral`，不用固定颜色。
- 次要材料用 `<details class="fold"><summary>…</summary><div class="fold-body">…</div></details>`。没有分组价值时用普通段落或列表。

摘要、指标、步骤和时间线的结构如下；Markdown 源里也可以直接写这些 HTML 块。指标的 `stat-d` 用 `data-k` 表示好坏（`ok`、`warn`、`danger`），不表示涨跌方向，不写时为中性色。时间线的当前项加 `aria-current="step"`。

```html
<section class="summary" aria-labelledby="summary-title">
  <h2 class="summary-title" id="summary-title">先看结论</h2>
  <ul><li>最重要的结论。</li></ul>
  <div class="decide"><h3 class="summary-title">需要你决定</h3><ol><li>待决事项。</li></ol></div>
</section>
<div class="stats">
  <div class="stat"><div class="stat-v">1,200<small>单</small></div><div class="stat-l">十月订单</div><div class="stat-d" data-k="ok">较上月 +8%</div></div>
</div>
<ol class="steps">
  <li><div class="step-t">备份配置</div><div class="step-d">写明命令、位置和完成标志。</div></li>
</ol>
<ol class="timeline">
  <li data-k="ok"><span class="tl-date">2026-07</span><b class="tl-title">灰度上线</b><span class="tl-desc">一句说明。</span></li>
</ol>
```

## 图形

图形使用唯一源码元素，类型取 `kchart`、`mermaid`、`layers`、`blocks` 或 `swimlane`：

```html
<pre data-viz="kchart" id="fig-enrollment">{"chart":"bar","title":"新注册用户逐季增长","data":[{"quarter":"Q1","users":120},{"quarter":"Q2","users":150}],"encode":{"category":"quarter","value":"users"}}</pre>
```

手写 HTML 用 `<div class="grid" data-cols="2">` 表达一行两列，按阅读顺序直接放两个 `pre`，或一个 `p` 和一个 `pre`。`data-cols` 取对应 Markdown 网格的列数或比例。通栏内容放在网格外，不手写派生图卡、列宽样式或脚本。

正文与图形输入只保存源码；派生 SVG 由运行时生成，不写回文件。图题写在源码内，不能另加一份与图形不一致的 HTML 标题。跨图链接引用该元素的 `id`：

```html
<p>趋势见 <a class="xref" href="#fig-enrollment"></a>。</p>
```

用 KChart `bar` 或 `bullet` 表达条形比较；用 KChart `data`、`encode` 描述数值图。用普通表格展示需要逐行查阅的记录。

## 代码

普通代码使用 `<pre data-lang="js"><code>…</code></pre>`，`data-lang` 填 Prism 的语言名或别名。Prism 在离线文档外壳中提供高亮；高亮是呈现增强，不改变代码内容和语义。长行允许横向滚动，不用插入硬换行改变原始代码。

## 评论

文档运行时允许读者选择标题、导语、摘要和各章节的文字并添加评论，目录除外；评论保存在当前浏览器本地。「复制全部」导出如下文本：

```text
Review comments on /path/doc.html
(⟦⟧ = selected text, rest is context; […] = omitted)

> 第二处⟦重复词⟧
改成具体名称

> 长选区的开头 […] 长选区的结尾
这段太长
```

每条先是 `>` 引用，后面是评论。引用在渲染后的正文里只对应一处：有重复或太短时带前后文，只有 `⟦⟧` 内是读者所选；`[…]` 表示中间省略，所选范围从开头一直到结尾。前后文仍无法区分时注明是第几处，原文已删除时注明原章节。说明行只在用到这些记号时出现。

接收评论时逐条定位原文，先判断是否要求修改；文档由 Markdown 生成时改 Markdown 源文件再重新生成。评论导出不是文档正文，除非作者明确将其转化为内容，否则不写回 HTML。

## 检查

文档类型与版式由 doc 产物审计；图题、图形语法、布局和模块覆盖由共享审计。布局或图形有变化时，执行显示检查并查看真实截图；截图应来自当前文档的真实渲染，不用手工绘制或复制图形截图。
