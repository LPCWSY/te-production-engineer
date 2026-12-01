const fs = require('node:fs/promises');
const path = require('node:path');
const {
  AlignmentType, Bookmark, BorderStyle, Document, Footer, HeadingLevel, ImageRun, InternalHyperlink, Packer, PageNumber,
  Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} = require('docx');
const { flowImages } = require('./flow.cjs');

const pageWidth = 11906;
const margin = 990;
const bodyWidth = pageWidth - 2 * margin;
const font = { ascii: 'Arial', hAnsi: 'Arial', eastAsia: 'Microsoft YaHei' };
const ink = '20384C';
const teal = '245780';
const edge = { style: BorderStyle.SINGLE, size: 4, color: 'D8E2E9' };
const noEdge = { style: BorderStyle.NIL, size: 0, color: 'FFFFFF' };

function runs(text, options = {}) {
  return String(text).split(/\r\n|\r|\n/).map((line, i) =>
    new TextRun({ text: line, ...options, ...(i ? { break: 1 } : {}) })
  );
}

function paragraph(text, options = {}) {
  return new Paragraph({ children: runs(text), ...options });
}

function heading(text, newPage = false, anchor) {
  const children = anchor ? [new Bookmark({ id: anchor, children: runs(text) })] : runs(text);
  return new Paragraph({children, heading: HeadingLevel.HEADING_1, pageBreakBefore: newPage });
}

function subject(text) {
  return paragraph(text, { heading: HeadingLevel.HEADING_2 });
}

function labeled(label, text) {
  return new Paragraph({
    children: [
      new TextRun({ text: label + '　', bold: true, color: ink }),
      ...runs(text),
    ],
  });
}

function grid(labels, data, widths) {
  const sizes = widths.map(percent => Math.floor(bodyWidth * percent / 100));
  sizes[sizes.length - 1] += bodyWidth - sizes.reduce((sum, width) => sum + width, 0);
  function row(values, header, rowNumber = 0) {
    return new TableRow({
      tableHeader: header, cantSplit: values.join('').length < 550,
      children: values.map((value, index) => new TableCell({
        width: { size: sizes[index], type: WidthType.DXA },
        shading: { fill: header ? 'DAE7EF' : rowNumber % 2 ? 'F4F7F9' : 'FFFFFF' },
        children: [new Paragraph({
          children: runs(value, { bold: header, color: header ? teal : ink, size: 20 }),
          spacing: { before: 0, after: 0, line: 260 },
        })],
      })),
    });
  }
  return new Table({
    layout: TableLayoutType.FIXED,
    width: { size: bodyWidth, type: WidthType.DXA },
    columnWidths: sizes,
    borders: { top: edge, bottom: edge, insideHorizontal: edge, insideVertical: noEdge, left: noEdge, right: noEdge },
    margins: { top: 55, bottom: 55, left: 85, right: 85 },
    rows: [row(labels, true), ...data.map((values, index) => row(values, false, index))],
  });
}

function opening(project, kind, title, entries, count) {
  const links = [new TextRun({text:'目录　',bold:true,color:ink})];
  for (const [anchor, name] of entries) {
    if (links.length > 1) links.push(new TextRun({text:'　 /　',color:'8B9BA7'}));
    links.push(new InternalHyperlink({anchor,children:runs(name,{color:teal,underline:{type:'single'}})}));
  }
  return [
    new Paragraph({
      children: runs(kind + '　 /　' + project.revision + '　 /　工程评审稿', { bold: true, size: 19, color: teal }),
      keepNext: true, spacing: { after: 64 },
    }),
    paragraph(title, { heading: HeadingLevel.TITLE }),
    labeled('项目', project.name), labeled('适用范围', project.scope), labeled('本版记录', count),
    new Paragraph({children:links, spacing:{before:75,after:80}}),
  ];
}

function evidence(sources, issues, newPage = false) {
  const result = [
    heading('依据文件与条款', newPage, 'evidence'),
    grid(['来源编号', '原件与定位'], sources.map(s => [s.id, s.ref]), [24, 76]),
    heading('项目未决事项', false, 'issues'),
  ];
  if (issues.length === 0) return [...result, paragraph('本版未登记未决事项。')];
  for (const issue of issues) {
    result.push(subject(issue.id), labeled('影响', issue.impact), labeled('待办', issue.action));
  }
  return result;
}

const cornerNames = { 'top-left': '左上', 'top-right': '右上', 'bottom-left': '左下', 'bottom-right': '右下' };
const endpointNames = new Map([['START', '进站'], ['END', '完成'], ['HOLD', '隔离'], ['REVIEW', '复判']]);

function legendParagraph(legend) {
  const children = [new TextRun({ text: '角标图例　', bold: true, color: ink })];
  for (const [index, mark] of legend.entries()) {
    if (index) children.push(new TextRun('　　'));
    children.push(new TextRun({ text: ' ' + mark.code + ' ', bold: true, color: 'FFFFFF', shading: { fill: teal } }),
      ...runs('  ' + mark.meaning + '（' + cornerNames[mark.corner] + '）'));
  }
  return new Paragraph({ children, spacing: { after: 120 } });
}

async function stationFlow(plan) {
  const body = [heading('工站流程', false, 'flow')];
  const legend = plan.dataLegend ?? [];
  if (!plan.routes?.length) {
    body.push(paragraph('站间路由待确认。图中列出已识别工站，连线待取得工艺依据后补入。'));
  }
  const figures = await flowImages(plan);
  for (const [index, figure] of figures.entries()) {
    if (figures.length > 1) body.push(heading('流程分图 ' + (index + 1) + ' / ' + figures.length, index > 0));
    // Enlarge compact diagrams within the text area while preserving their aspect ratio.
    const scale = Math.min(1.18, 625 / figure.width, (index === 0 ? 410 : 680) / figure.height);
    body.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new ImageRun({
        type: 'png', data: figure.png,
        transformation: { width: Math.round(figure.width * scale), height: Math.round(figure.height * scale) },
        altText: { title: '测试站流程图', name: '工站流程 ' + (index + 1), description: '连线条件及数据角标详见文内对应表。' },
      })],
      spacing: { before: 60, after: 90 },
    }));
  }
  if (legend.length) body.push(legendParagraph(legend));
  if (plan.routes?.length) {
    body.push(subject('流转条件与依据'), grid(['路线', '起点 → 去向', '放行与异常条件', '依据'], plan.routes.map((route, i) => [
      'R'+String(i + 1).padStart(2,'0'), (endpointNames.get(route.from) ?? route.from) + ' → ' + (endpointNames.get(route.to) ?? route.to),
      route.condition, route.source,
    ]), [8, 30, 43, 19]));
  }
  return body;
}

function markRows(station, legend) {
  const rows = [];
  for (const mark of station.dataMarks ?? []) {
    const def = legend.get(mark.code);
    const label = mark.code + ' · ' + cornerNames[def.corner];
    const fieldList = mark.fields.length ? mark.fields : [''];
    for (let offset = 0; offset < fieldList.length; offset += 8) {
      const lines = fieldList.slice(offset, offset + 8);
      if (offset === 0 && mark.note) lines.push(mark.note);
      rows.push([label, def.meaning, lines.filter(Boolean).join('， '), mark.source]);
    }
  }
  return rows;
}

async function outline(plan) {
  const assignments = new Map(plan.requirements.map(r => [r.id, []]));
  for (const station of plan.stations) {
    for (const step of station.steps) {
      for (const id of step.requirements) assignments.get(id).push(station.id + ' / ' + step.id);
    }
  }
  const body = [
    ...opening(plan.project, 'PLTS', '产线测试大纲',
      [['flow','工站流程'],['stations','工站规格'],['trace','要求追溯'],['evidence','引用文件'],['issues','未决事项']],
      plan.stations.length + ' 个工站　 /　' + plan.requirements.length + ' 项测试要求　 /　' + plan.issues.length + ' 项待确认'),
    ...await stationFlow(plan),
    heading('工站规格与数据去向', true, 'stations'),
  ];
  const legend = new Map((plan.dataLegend ?? []).map(mark => [mark.code, mark]));
  for (const station of plan.stations) {
    body.push(
      subject(station.id + '　' + station.title),
      labeled('测试目的', station.purpose), labeled('进站', station.entry), labeled('出站', station.exit),
    );
    const rows = markRows(station, legend);
    if (rows.length) body.push(grid(['角标', '含义', '记录字段或数据去向', '依据'], rows, [14, 19, 49, 18]));
    if (station.dataMarkNote || !rows.length) {
      body.push(labeled('角标说明', station.dataMarkNote || '待确认。请对照工站规格及数据定义核实本站标记。'));
    }
  }
  body.push(heading('测试要求追溯', false, 'trace'));
  const traceRows = plan.requirements.map(req => {
    const steps = assignments.get(req.id);
    const mapping = steps.length ? steps.join('； ') : '工站待确认，见 ' + req.issue;
    return [req.title+'\n'+req.id, req.criterion, mapping, req.sources.join('、')+(req.issue ? '\n待确认　'+req.issue : '')];
  });
  return [...body, grid(['要求与编号','适用条件与判定','工站 / 步骤','来源与未决项'],traceRows,[19,34,30,17]),
    ...evidence(plan.sources, plan.issues, true)];
}

function stationBody(plan, station) {
  const reqIds = new Set(station.steps.flatMap(step => step.requirements));
  const scope = plan.requirements.filter(req => reqIds.has(req.id));
  const sourceIds = new Set(scope.flatMap(req => req.sources));
  const body = [
    ...opening(plan.project, 'TSS　 /　' + station.id, station.title,
      [['station','工站条件'],['steps','执行顺序'],['records','采集映射'],['trace','要求追溯'],['evidence','引用文件'],['issues','未决事项']],
      station.steps.length + ' 个步骤　 /　' + scope.length + ' 项 PLTS 要求'),
    heading('工站条件',false,'station'),
    grid(['核对项目','工站要求'],[
      ['测试目的',station.purpose],
      ['设备与治具',station.equipment.length ? station.equipment.join('、') : '本版未列出专用设备。'],
      ['进站条件',station.entry],['出站条件',station.exit],['异常处置',station.failure]], [18,82]),
    heading('执行顺序与判定',false,'steps'),
  ];
  for (const [index, step] of station.steps.entries()) {
    const names = scope.filter(req => step.requirements.includes(req.id)).map(req=>req.title);
    body.push(subject(String(index + 1).padStart(2,'0') + '　' + names.join('、') + '　 /　' + step.id),
      grid(['操作','判定与处置'],[[step.action,step.check]],[49,51]),
      labeled('对应要求', step.requirements.join('、')));
    if (step.recordNote) body.push(labeled('记录说明', step.recordNote));
  }
  body.push(heading('采集字段与写入说明',true,'records'));
  for (const step of station.steps) {
    body.push(subject(step.id));
    const mapped = Object.entries(step.fieldMap || {[step.requirements.join('、')]:step.records});
    const rows = [];
    for (const [req, fields] of mapped) {
      const groups = new Map();
      if (!fields.length) rows.push([req,'—', step.recordNote || '本步骤未指定采集字段。']);
      for (const field of fields) {
        const [table,col] = field.split('.');
        if (!groups.has(table)) groups.set(table,[]);
        groups.get(table).push(col);
      }
      for (const [table,columns] of groups) rows.push([req,table,columns.join('， ')]);
    }
    if (rows.length) body.push(grid(['关联要求','数据表','采集字段'],rows,[24,22,54]));
  }
  return [...body, heading('本站 PLTS 条款', false, 'trace'),
    grid(['要求编号', '要求及判定条件', '来源编号'],
      scope.map(req => [req.id, req.title + '\n' + req.criterion + (req.issue ? '\n关联未决项　' + req.issue : ''), req.sources.join('\n')]), [23, 54, 23]),
    ...evidence(plan.sources.filter(s => sourceIds.has(s.id)), plan.issues)];
}

function makeDocument(project, label, body) {
  const style = (size, color, before, after) => ({
    run: { size, font, color, bold: true },
    paragraph: { keepNext: true, keepLines: true, spacing: { before, after } },
  });
  const docStyles = {
    document: {
      run: { font, size: 21, color: ink, language: { value: 'zh-CN', eastAsia: 'zh-CN' } },
      paragraph: { spacing: { after: 60, line: 284 }, widowControl: true },
    },
    title: style(40, '000000', 0, 150),
    heading1: style(28, teal, 190, 90),
    heading2: style(23, ink, 125, 50),
  };
  const footer = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.RIGHT,
      children: [new TextRun({
        size: 17, color: '586773',
        children: [label + '　' + project.revision + '　｜　第 ', PageNumber.CURRENT, ' 页'],
      })],
    })],
  });
  return new Document({
    title: project.name + ' ' + label, creator: '产测开发工程师',
    styles: { default: docStyles },
    sections: [{
      properties: { page: { size: { width: pageWidth, height: 16838 },
        margin: { top: 990, bottom: 990, left: margin, right: margin, footer: 470 } } },
      footers: { default: footer }, children: body,
    }],
  });
}

async function writeDocs(plan, directory) {
  const stationsDir = path.join(directory, 'TSS');
  await fs.mkdir(stationsDir, { recursive: true });
  const write = async (file, label, body) => {
    const doc = makeDocument(plan.project, label, body);
    await fs.writeFile(file, await Packer.toBuffer(doc));
  };
  await write(path.join(directory, 'PLTS.docx'), 'PLTS', await outline(plan));
  for (const station of plan.stations) {
    await write(path.join(stationsDir, station.id + '.docx'), 'TSS ' + station.id, stationBody(plan, station));
  }
}

module.exports = { writeDocs };
