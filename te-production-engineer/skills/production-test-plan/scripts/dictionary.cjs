const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ink = '#203647';
const navy = '#163448';
const teal = '#0D6765';
const pale = '#EEF6F5';
const headerRow = 4;
const cellFont = 'Microsoft YaHei';

// Approximate display width in 10-point text. Excel does not always recalculate
// wrapped row heights when opening a generated workbook.
function wrappedLines(value, pixels) {
  return String(value ?? '').split('\n').reduce((count, line) => {
    const width = Array.from(line, c => c.codePointAt(0) < 128 ? 7.4 : 14).reduce((a, b) => a + b, 0);
    return count + Math.max(1, Math.ceil(width / (pixels - 22)));
  }, 0);
}

function addSheet(book, name, tableName, guide, headers, widths, rows, titleText = name) {
  if (rows.length > 1048576 - headerRow) throw new Error(name + ' 超过 Excel 的单页行数限制');
  const sheet = book.worksheets.add(name);
  sheet.showGridLines = false;
  sheet.tabColor = name === '待确认项' ? '#976020' : teal;
  const title = sheet.getRangeByIndexes(0, 0, 1, headers.length);
  title.merge();
  sheet.getCell(0, 0).values = [[titleText]];
  title.format.fill = navy;
  title.format.font = { name: cellFont, size: 16, bold: true, color: '#FFFFFF' };
  title.format.verticalAlignment = 'center';
  title.format.rowHeightPx = 42;
  const hint = sheet.getRangeByIndexes(1, 0, 1, headers.length);
  hint.merge();
  sheet.getCell(1, 0).values = [[guide]];
  hint.format.fill = pale;
  hint.format.font = { name: cellFont, size: 10, color: navy };
  hint.format.wrapText = true;
  hint.format.verticalAlignment = 'center';
  hint.format.rowHeightPx = Math.max(34, wrappedLines(guide, widths.reduce((sum, width) => sum + width, 0)) * 20 + 8);
  const data = [headers, ...rows].map(row => row.map(value => {
    if (typeof value === 'string' && value.length > 32767) throw new Error(name + ' 的文本超出 Excel 单元格长度限制');
    return typeof value === 'string' && value.startsWith('=') ? "'" + value : value;
  }));
  const area = sheet.getRangeByIndexes(headerRow - 1, 0, data.length, headers.length);
  area.values = data;
  if (rows.length && tableName) {
    const table = sheet.tables.add(area, true, tableName);
    table.style = 'TableStyleLight1';
    table.showBandedRows = false;
  }
  area.format.font = { name: cellFont, size: 10, color: ink };
  area.format.verticalAlignment = 'center';
  area.format.wrapText = true;
  const header = sheet.getRangeByIndexes(headerRow - 1, 0, 1, headers.length);
  header.format.fill = teal;
  header.format.font = { name: cellFont, size: 10, bold: true, color: '#FFFFFF' };
  header.format.rowHeightPx = 32;
  widths.forEach((width, i) => { sheet.getCell(0, i).format.columnWidthPx = width; });
  rows.forEach((row, i) => {
    const lines = Math.max(...row.map((v, j) => wrappedLines(v, widths[j])));
    sheet.getCell(i + headerRow, 0).format.rowHeightPx = Math.min(540, 9 + 20 * lines);
    if (i % 2 === 0) sheet.getRangeByIndexes(i + headerRow, 0, 1, headers.length).format.fill = '#F2F7F7';
  });
  sheet.freezePanes.freezeRows(headerRow);
  return sheet;
}

async function writeDictionary(plan, directory) {
  let modulePath;
  try {
    modulePath = require.resolve('@oai/artifact-tool');
  } catch (error) {
    throw new Error('无法加载 Excel 生成组件，请将 NODE_PATH 设置为 Codex 工作区依赖提供的 node_modules。', { cause: error });
  }
  const { Workbook, SpreadsheetFile } = await import(pathToFileURL(modulePath).href);
  const book = Workbook.create();
  const fields = [];
  const keys = [];
  for (const t of plan.tables) {
    for (const c of t.columns) {
      let defaultValue = '未指定';
      if (Object.hasOwn(c, 'default')) {
        defaultValue = typeof c.default === 'string' ? "'" + c.default.replaceAll("'", "''") + "'" : c.default;
      }
      fields.push([t.name, c.name, c.type, c.nullable ? '是' : '否', defaultValue, c.unit, c.description]);
    }
    keys.push([t.name, '主键', 'PRIMARY', t.primaryKey.join(', '), '', '']);
    for (const index of t.indexes) {
      keys.push([t.name, index.unique ? '唯一索引' : '普通索引', index.name, index.columns.join(', '), '', '']);
    }
    for (const fk of t.foreignKeys) {
      keys.push([t.name, '外键', '', fk.columns.join(', '), fk.table, fk.references.join(', ')]);
    }
  }

  const byId = new Map(plan.requirements.map(r => [r.id, r]));
  const assigned = new Set();
  const trace = [];
  const steps = [];
  for (const station of plan.stations) {
    for (const step of station.steps) {
      steps.push([station.id, station.title, step.id, step.action, step.check, step.recordNote ?? '']);
      for (const id of step.requirements) {
        assigned.add(id);
        const records = step.fieldMap === undefined ? step.records : step.fieldMap[id];
        for (const field of records.length ? records : ['']) {
          trace.push([id, byId.get(id).title, station.id, step.id, field, byId.get(id).issue ?? '']);
        }
      }
    }
  }
  for (const req of plan.requirements) {
    if (!assigned.has(req.id) && req.issue) {
      trace.push([req.id, req.title, '', '', '', req.issue]);
    }
  }

  const sections = [
    ['表清单', '确定每一张表保存哪类记录，以及一行代表什么。'],
    ['字段定义', '按物理表名筛选，核对类型、单位、默认值和可空性。'],
    ['键与索引', '查主键、唯一索引与外键，并核对联合键的字段顺序。'],
    ['需求追溯', '从 PLTS 条款定位 TSS 步骤及实际入库字段。'],
    ['测试要求', '按条款编号查适用条件、判据、来源及关联问题。'],
    ['工站步骤', '按工站和步骤编号查操作、判定与记录细节。'],
    ['资料来源', '沿来源编号回到文件、版本和条款。'],
    ['待确认项', '按问题编号查看影响范围、待办和确认依据。'],
  ];
  const index = addSheet(book, '项目', '', plan.project.name + '  ·  ' + plan.project.revision + '  ·  工程评审稿',
    ['导航', '内容与使用方式'], [300, 620],
    [['适用范围', plan.project.scope],
      ['交付范围', plan.tables.length + ' 张表 · ' + fields.length + ' 个字段 · ' +
        plan.stations.length + ' 个工站 · ' + plan.requirements.length + ' 条测试要求 · ' + plan.issues.length + ' 项待确认'],
      ...sections], '产测数据库定义');
  sections.forEach(([name], i) => {
    const row = headerRow + 2 + i;
    index.getCell(row, 0).formulas = [['=HYPERLINK("#\'' + name + '\'!A1","' + name + '")']];
    index.getCell(row, 0).format.font = { name: cellFont, size: 11, bold: true, color: teal, underline: 'single' };
  });
  addSheet(book, '表清单', 'TableCatalog', '一行对应一张物理表，适合先核对数据粒度。', ['物理表名', '用途与记录粒度'], [230, 640],
    plan.tables.map(t => [t.name, t.description]));
  addSheet(book, '字段定义', 'FieldDictionary', '以物理表名和列名定位。默认值“未指定”表示 DDL 中无显式默认值。',
    ['物理表名', '字段名', 'SQL 类型', '允许空值', 'SQL 默认值', '单位', '字段说明'], [145, 168, 118, 86, 108, 65, 340], fields);
  addSheet(book, '键与索引', 'KeyDefinitions', '联合键按列出的顺序读取。引用表和引用字段用于外键。',
    ['物理表名', '类型', '名称', '本表字段（按序）', '引用表', '引用字段（按序）'], [130, 90, 155, 210, 140, 210], keys);
  addSheet(book, '需求追溯', 'Traceability', '一行是一条条款、工站步骤与字段的关联。设定与理由可在“测试要求”“工站步骤”和“待确认项”核对。',
    ['PLTS 条款', '需求名称', '工站编号', 'TSS 步骤', '表.字段', '待确认编号'], [124, 169, 123, 151, 239, 120], trace);
  addSheet(book, '测试要求', 'RequirementCatalog', '判定条件和来源按 PLTS 条款保留。依据原文定位见“资料来源”。',
    ['PLTS 条款', '需求名称', 'PLTS 判据', '来源编号', '待确认编号'], [123, 157, 440, 140, 125],
    plan.requirements.map(req => [req.id, req.title, req.criterion, req.sources.join('\n'), req.issue ?? '']));
  addSheet(book, '工站步骤', 'StationSteps', '工站编号与步骤编号共同标识执行记录，可从“需求追溯”按这两列定位。',
    ['工站编号', '工站名称', '步骤编号', 'TSS 动作', 'TSS 判据', '记录说明'], [111, 135, 142, 265, 240, 210], steps);
  addSheet(book, '资料来源', 'SourceCatalog', '每个编号对应版本、章节和适用条件。', ['来源编号', '文件版本与定位'], [160, 727],
    plan.sources.map(s => [s.id, s.ref]));
  addSheet(book, '待确认项', 'OpenIssues', '以评审确认记录更新问题处置和对应交付物。', ['问题编号', '影响范围', '待办与确认依据'], [150, 325, 432],
    plan.issues.map(i => [i.id, i.impact, i.action]));
  const output = path.join(directory, '数据库定义.xlsx');
  await fs.mkdir(directory, { recursive: true });
  // The runtime also writes its inspection log beside the workbook. Keep
  // export intermediates in their own directory and deliver only the XLSX.
  const tmp = await fs.mkdtemp(path.join(directory, '.xlsx-'));
  try {
    book.recalculate();
    const result = await SpreadsheetFile.exportXlsx(book);
    const tempFile = path.join(tmp, 'dictionary.xlsx');
    await result.save(tempFile);
    await fs.rename(tempFile, output);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return output;
}

module.exports = { writeDictionary };
