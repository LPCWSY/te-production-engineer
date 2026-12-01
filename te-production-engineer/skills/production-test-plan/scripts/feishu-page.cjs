'use strict';

// Feishu docx v1 "Create blocks": block_type + matching payload; link.url uses URL encoding.
// https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document-block/create
// The publisher submits the returned flat blocks in batches of at most 50.
const blockTypes = { text: 2, heading2: 4, heading3: 5, bullet: 12 };
const paragraphLength = 1000;

function fileLink(url) {
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('飞书交付物缺少有效的网页链接');
  }
  return { link: { url: encodeURIComponent(url) } };
}

// Split long prose without losing Unicode surrogate pairs. Link styling follows every fragment.
function append(blocks, kind, content, style) {
  let fragment = '';
  function flush() {
    if (!fragment) return;
    const run = { content: fragment };
    if (style) run.text_element_style = style;
    blocks.push({ block_type: blockTypes[kind], [kind]: { elements: [{ text_run: run }] } });
    kind = 'text';
    fragment = '';
  }
  for (const character of content) {
    if (fragment.length + character.length > paragraphLength) flush();
    fragment += character;
  }
  flush();
}

function buildLegacyPageBlocks(plan, files) {
  const { project, stations = [], requirements = [], tables = [], routes = [], dataLegend = [], issues = [] } = plan;
  const byPath = new Map();
  for (const file of files) {
    const name = file.path.replaceAll('\\', '/');
    if (byPath.has(name)) throw new Error('飞书交付物路径重复 ' + name);
    byPath.set(name, fileLink(file.url));
  }
  const blocks = [];
  function attachment(path, label) {
    const link = byPath.get(path);
    if (!link) return false;
    append(blocks, 'bullet', label, link);
    byPath.delete(path);
    return true;
  }
  append(blocks, 'text', project.name + '　｜　' + project.revision + '　｜　工程评审稿', { bold: true });
  append(blocks, 'text', project.scope);
  append(blocks, 'text', requirements.length + ' 条测试要求　·　' + stations.length + ' 个工站　·　' +
    tables.length + ' 张数据表　·　' + issues.length + ' 项待确认');

  append(blocks, 'heading2', '测试大纲与数据库');
  attachment('PLTS.docx', 'PLTS 产线测试大纲（含工站流程图与数据角标）');
  attachment('数据库定义.xlsx', '数据库定义表（字段、约束与采集映射）');
  attachment('schema.sql', '数据库建表脚本（MySQL）');

  append(blocks, 'heading2', '工站测试规格');
  for (const station of stations) {
    const label = station.id + '　' + station.title;
    if (!attachment('TSS/' + station.id + '.docx', label + '　·　打开 TSS')) {
      append(blocks, 'bullet', label + '　·　本站 TSS 待上传');
    }
    if (station.purpose) append(blocks, 'text', station.purpose);
  }
  if (byPath.size) {
    append(blocks, 'heading2', '随附文件');
    for (const path of [...byPath.keys()]) attachment(path, path);
  }

  append(blocks, 'heading2', '工艺流转');
  if (routes.length) {
    const labels = new Map([['START', '进站'], ['END', '完成'], ['HOLD', '隔离'], ['REVIEW', '复判'],
      ...stations.map(station => [station.id, station.title])]);
    for (const route of routes.slice(0, 8)) {
      const from = labels.get(route.from) || route.from;
      const to = labels.get(route.to) || route.to;
      append(blocks, 'bullet', from + ' → ' + to + '　' + (route.label || route.condition));
    }
    if (routes.length > 8) append(blocks, 'text', '其余 ' + (routes.length - 8) + ' 条流转及完整放行条件见 PLTS 工站流程图及路由表。');
  } else {
    append(blocks, 'text', '本版工站间的流转条件待确认。');
  }
  for (const entry of dataLegend) append(blocks, 'text', '角标 ' + entry.code + '　' + entry.meaning);

  append(blocks, 'heading2', '项目待确认事项');
  if (!issues.length) append(blocks, 'text', '本版未登记待确认事项。');
  for (const issue of issues) {
    append(blocks, 'bullet', issue.id + '　' + issue.impact);
    append(blocks, 'text', '待办　' + issue.action);
  }
  return blocks;
}

function listPreview(items, limit) {
  const shown = items.slice(0, limit).join('、');
  return items.length > limit ? shown + ' 等 ' + items.length + ' 项' : shown;
}

function buildPageBlocks(plan, files, { nativeFlow = false } = {}) {
  const { project, stations = [], requirements = [], tables = [], routes = [], dataLegend = [], issues = [] } = plan;
  const blocks = [];
  const attachments = new Map();
  for (const file of files) {
    const name = file.path.replaceAll('\\', '/');
    if (attachments.has(name)) throw new Error('飞书交付物路径重复 ' + name);
    attachments.set(name, fileLink(file.url));
  }
  function attachment(path, kind, label) {
    const link = attachments.get(path);
    append(blocks, kind, link ? label : label + '（待上传）', link);
    attachments.delete(path);
  }

  append(blocks, 'heading2', '方案概览');
  append(blocks, 'text', project.name + '　｜　' + project.revision + '　｜　工程评审稿', { bold: true });
  append(blocks, 'text', project.scope);
  append(blocks, 'text', stations.length + ' 个工站　·　' + requirements.length + ' 条要求　·　' +
    tables.length + ' 张表　·　' + issues.length + ' 项待确认');

  append(blocks, 'heading2', '工站流程');
  if (nativeFlow) blocks.push({ block_type: 43, board: {} });
  if (!routes.length) {
    append(blocks, 'text', '工站之间的路径和放行条件待确认。');
  } else {
    const names = new Map([['START', '开始'], ['END', '完成'], ['HOLD', '隔离'], ['REVIEW', '复判'],
      ...stations.map(station => [station.id, station.title])]);
    append(blocks, 'heading3', '流转条件');
    for (const [i, route] of routes.slice(0, 6).entries()) {
      append(blocks, 'bullet', 'R' + String(i + 1).padStart(2, '0') + '　' + (names.get(route.from) || route.from) + ' → ' + (names.get(route.to) || route.to) +
        '　' + route.condition + '　〔' + route.source + '〕');
    }
    if (routes.length > 6) append(blocks, 'text', '完整的 ' + routes.length + ' 条路径与放行条件见 PLTS。');
  }
  if (dataLegend.length) {
    append(blocks, 'text', dataLegend.map(entry => entry.code + '　' + entry.meaning).join('　｜　'));
  }
  attachment('PLTS.docx', 'bullet', '打开 PLTS · 工站流程图、数据角标与完整判定条件');

  append(blocks, 'heading2', '工站规格');
  const stepsByRequirement = new Map();
  for (const station of stations) {
    attachment('TSS/' + station.id + '.docx', 'heading3', station.id + '　' + station.title + ' · TSS');
    if (station.purpose) append(blocks, 'text', station.purpose);
    for (const mark of station.dataMarks || []) {
      const details = [listPreview(mark.fields, 5), mark.note].filter(Boolean).join('。');
      append(blocks, 'bullet', mark.code + '　' + details + '　〔' + mark.source + '〕');
    }
    if (station.dataMarkNote) append(blocks, 'text', station.dataMarkNote);
    else if (!station.dataMarks?.length) append(blocks, 'text', '本站数据角标待确认。');
    for (const step of station.steps || []) {
      for (const id of step.requirements) {
        if (!stepsByRequirement.has(id)) stepsByRequirement.set(id, []);
        stepsByRequirement.get(id).push(station.id + '/' + step.id);
      }
    }
  }

  append(blocks, 'heading2', '条款追溯');
  for (const req of requirements.slice(0, 6)) {
    append(blocks, 'bullet', req.id + '　' + req.title + '　〔' + req.sources.join('、') + '〕', { bold: true });
    append(blocks, 'text', req.criterion);
    const steps = stepsByRequirement.get(req.id);
    append(blocks, 'text', steps ? '执行步骤　' + listPreview(steps, 4) : '工站分配待确认' + (req.issue ? '　' + req.issue : ''));
  }
  if (requirements.length > 6) append(blocks, 'text', '首页列出前 6 条要求，完整追溯关系见数据库定义表。');
  attachment('数据库定义.xlsx', 'bullet', '打开数据库定义表 · 需求追溯、步骤与物理字段');

  append(blocks, 'heading2', '待确认事项');
  if (!issues.length) append(blocks, 'text', '本版未登记待确认事项。');
  for (const issue of issues) {
    append(blocks, 'bullet', issue.id + '　' + issue.impact);
    append(blocks, 'text', '待办　' + issue.action);
  }

  append(blocks, 'heading2', '建表与归档文件');
  for (const table of tables.slice(0, 3)) {
    append(blocks, 'text', table.name + '　' + table.description);
  }
  attachment('schema.sql', 'bullet', '打开 MySQL 建表脚本 · schema.sql');
  for (const name of [...attachments.keys()]) attachment(name, 'bullet', name);
  return blocks;
}

module.exports = { buildPageBlocks, buildLegacyPageBlocks };
