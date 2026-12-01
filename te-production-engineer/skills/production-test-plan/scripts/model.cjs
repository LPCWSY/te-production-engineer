// Structural checks shared by the draft exporters. Run these before writing files.
const plainId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const sqlName = /^[a-z][a-z0-9_]{0,63}$/;
const markCode = /^\S(?:[^\r\n\t]*\S)?$/u;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function list(values, label, allowEmpty = false) {
  check(Array.isArray(values) && (allowEmpty || values.length), label + ' 应为数组' + (allowEmpty ? '' : '且至少有一项'));
  return values;
}

function words(value, label) {
  check(typeof value === 'string' && value.trim().length > 0, label + ' 缺少文字');
  check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value), label + ' 含无效控制字符');
}

function fields(row, names, label) {
  for (const key of names) words(row[key], label + '.' + key);
}

function supportedKeys(row, names, label) {
  check(row && typeof row === 'object' && !Array.isArray(row), label + ' 应为对象');
  for (const key of Object.keys(row)) {
    check(names.includes(key), label + ' 含无法导出的属性 ' + key + '，请扩充模板或单独编制');
  }
}

function indexRows(values, key, label, pattern = plainId, allowEmpty = false) {
  const map = new Map();
  for (const row of list(values, label, allowEmpty)) {
    check(row && typeof row === 'object' && typeof row[key] === 'string' && pattern.test(row[key]), label + ' 的 ' + key + ' 无效');
    check(!map.has(row[key]), label + ' 重复 ' + row[key]);
    map.set(row[key], row);
  }
  return map;
}

function links(values, known, label, allowEmpty = false) {
  list(values, label, allowEmpty);
  check(new Set(values).size === values.length, label + ' 出现重复引用');
  for (const value of values) check(known.has(value), label + ' 引用不存在 ' + value);
}

function supportedType(type) {
  if (typeof type !== 'string') return false;
  if (/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|BIGINT|FLOAT|DOUBLE)(?: UNSIGNED)?$|^(?:DATE|DATETIME|TIMESTAMP|TEXT|BOOLEAN)$/.test(type)) return true;
  const chars = /^(CHAR|VARCHAR)\(([1-9]\d*)\)$/.exec(type);
  if (chars) return Number(chars[2]) <= (chars[1] === 'CHAR' ? 255 : 16383);
  const decimal = /^DECIMAL\(([1-9]\d?),(0|[1-9]\d?)\)(?: UNSIGNED)?$/.exec(type);
  return decimal && +decimal[1] <= 65 && +decimal[2] <= Math.min(30, +decimal[1]);
}

function checkTables(tables) {
  const tableMap = indexRows(tables, 'name', 'tables', sqlName);
  const dataFields = new Set();
  const columnMaps = new Map();
  for (const table of tables) {
    const ctx = table.name;
    supportedKeys(table, ['name', 'description', 'primaryKey', 'indexes', 'foreignKeys', 'columns'], ctx);
    words(table.description, ctx + '.description');
    const columns = indexRows(table.columns, 'name', ctx + '.columns', sqlName);
    columnMaps.set(ctx, columns);
    for (const col of columns.values()) {
      const field = ctx + '.' + col.name;
      supportedKeys(col, ['name', 'type', 'description', 'unit', 'nullable', 'default'], field);
      dataFields.add(field);
      fields(col, ['description', 'unit'], field);
      check(supportedType(col.type), field + ' 不支持的 MySQL 类型 ' + col.type);
      check(typeof col.nullable === 'boolean', field + ' 缺少布尔值 nullable');
      if (Object.hasOwn(col, 'default')) {
        const value = col.default;
        const literal = Number.isFinite(value) || (typeof value === 'string' && !/[\\\u0000-\u001f]/.test(value));
        check(literal && col.type !== 'TEXT', field + ' 默认值须为此类型可用的常量');
      }
    }
    links(table.primaryKey, columns, ctx + '.primaryKey');
    for (const key of table.primaryKey) check(!columns.get(key).nullable, ctx + ' 主键不可为空 ' + key);
    indexRows(table.indexes, 'name', ctx + '.indexes', sqlName, true);
    for (const idx of table.indexes) {
      supportedKeys(idx, ['name', 'columns', 'unique'], ctx + '.' + idx.name);
      check(idx.name !== 'primary', ctx + ' 索引名 primary 已保留');
      links(idx.columns, columns, ctx + '.' + idx.name);
      check(typeof idx.unique === 'boolean', idx.name + ' 的 unique 须为布尔值');
    }
  }
  for (const table of tables) {
    for (const fk of list(table.foreignKeys, table.name + '.foreignKeys', true)) {
      supportedKeys(fk, ['table', 'columns', 'references'], table.name + '.foreignKeys');
      const parent = tableMap.get(fk.table);
      check(parent, table.name + ' 外键目标表不存在 ' + fk.table);
      const label = table.name + ' → ' + parent.name;
      links(fk.columns, columnMaps.get(table.name), label);
      links(fk.references, columnMaps.get(fk.table), label);
      const parentKeys = [parent.primaryKey, ...parent.indexes.filter(i => i.unique).map(i => i.columns)];
      check(parentKeys.some(key => JSON.stringify(key) === JSON.stringify(fk.references)), label + ' 外键目标须为完整主键或唯一键，顺序相同');
      check(fk.columns.length === fk.references.length, label + ' 外键列数量不一致');
      fk.columns.forEach((col, n) => {
        check(columnMaps.get(table.name).get(col).type === columnMaps.get(fk.table).get(fk.references[n]).type,
          label + ' 外键字段类型不一致 ' + col);
      });
    }
  }
  return dataFields;
}

function reachable(initial, neighbors) {
  const visited = new Set(initial);
  const queue = [...visited];
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighbors.get(queue[i])) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited;
}

function checkRoutes(routes, stations, sources) {
  const ends = ['END', 'HOLD', 'REVIEW'];
  const endpoints = ['START', ...ends];
  for (const id of endpoints) check(!stations.has(id), '工站编号与流程端点重名 ' + id);
  const nodes = [...endpoints, ...stations.keys()];
  const forward = new Map(nodes.map(id => [id, new Set()]));
  const backward = new Map(nodes.map(id => [id, new Set()]));
  const edges = new Set();
  for (const [i, route] of list(routes, 'routes').entries()) {
    const label = 'routes[' + i + ']';
    supportedKeys(route, ['from', 'to', 'condition', 'source', 'label'], label);
    fields(route, ['from', 'to', 'condition', 'source'], label);
    if (route.label !== undefined) words(route.label, label + '.label');
    const { from, to, condition, source } = route;
    check(from === 'START' || stations.has(from), label + ' 起点必须是 START 或现有工站 ' + from);
    check(ends.includes(to) || stations.has(to), label + ' 去向必须是终点或现有工站 ' + to);
    check(sources.has(source), label + ' 引用不存在的来源 ' + source);
    const edge = JSON.stringify([from, to, condition.trim()]);
    check(!edges.has(edge), label + ' 重复的流转条件 ' + from + ' → ' + to);
    edges.add(edge);
    forward.get(from).add(to);
    backward.get(to).add(from);
  }
  const fromStart = reachable(['START'], forward);
  const toEnd = reachable(ends, backward);
  for (const id of stations.keys()) {
    check(fromStart.has(id), '从 START 无法到达工站 ' + id);
    check(toEnd.has(id), '工站 ' + id + ' 没有通向 END、HOLD 或 REVIEW 的路径');
  }
}

function checkLegend(entries) {
  const legend = indexRows(entries, 'code', 'dataLegend', markCode, true);
  const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
  for (const entry of legend.values()) {
    const label = 'dataLegend.' + entry.code;
    supportedKeys(entry, ['code', 'meaning', 'corner'], label);
    fields(entry, ['code', 'meaning'], label);
    check(corners.includes(entry.corner), label + ' 的 corner 须为 ' + corners.join('、'));
  }
  return legend;
}

function checkStationMarks(station, legend, sources) {
  if (station.dataMarkNote !== undefined) words(station.dataMarkNote, station.id + '.dataMarkNote');
  if (station.dataMarks === undefined) return;
  const stationFields = new Set(station.steps.flatMap(step => step.records));
  const marks = indexRows(station.dataMarks, 'code', station.id + '.dataMarks', markCode, true);
  for (const mark of marks.values()) {
    const label = station.id + '.dataMarks.' + mark.code;
    supportedKeys(mark, ['code', 'fields', 'source', 'note'], label);
    check(legend.has(mark.code), label + ' 没有对应的项目图例');
    check(sources.has(mark.source), label + ' 引用不存在的来源 ' + mark.source);
    links(mark.fields, stationFields, label + '.fields（本站采集字段）', true);
    if (!mark.fields.length || mark.note !== undefined) words(mark.note, label + '.note');
  }
}

function validate(plan) {
  supportedKeys(plan, ['project', 'sources', 'requirements', 'tables', 'stations', 'issues', 'routes', 'dataLegend'], 'plan');
  supportedKeys(plan.project, ['name', 'revision', 'scope'], 'project');
  fields(plan.project, ['name', 'revision', 'scope'], 'project');
  const sources = indexRows(plan.sources, 'id', 'sources');
  for (const source of sources.values()) {
    supportedKeys(source, ['id', 'ref'], source.id);
    words(source.ref, source.id);
  }
  const issues = indexRows(plan.issues, 'id', 'issues', plainId, true);
  for (const issue of issues.values()) {
    supportedKeys(issue, ['id', 'impact', 'action'], issue.id);
    fields(issue, ['impact', 'action'], issue.id);
  }
  const reqs = indexRows(plan.requirements, 'id', 'requirements');
  for (const req of reqs.values()) {
    supportedKeys(req, ['id', 'title', 'criterion', 'sources', 'issue'], req.id);
    if (req.issue !== undefined) check(issues.has(req.issue), req.id + ' 的待确认编号不存在 ' + req.issue);
    fields(req, ['title', 'criterion'], req.id);
    links(req.sources, sources, req.id + '.sources');
  }
  const dataFields = checkTables(plan.tables);
  const covered = new Set();
  const filenames = new Set();
  const stations = indexRows(plan.stations, 'id', 'stations');
  if (plan.routes !== undefined) checkRoutes(plan.routes, stations, sources);
  const legend = checkLegend(plan.dataLegend === undefined ? [] : plan.dataLegend);
  for (const station of stations.values()) {
    supportedKeys(station, ['id', 'title', 'purpose', 'equipment', 'entry', 'exit', 'failure', 'steps', 'dataMarks', 'dataMarkNote'], station.id);
    const name = station.id.toUpperCase();
    check(!filenames.has(name) && !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(name), '工站文件名冲突 ' + name);
    filenames.add(name);
    fields(station, ['title', 'purpose', 'entry', 'exit', 'failure'], station.id);
    for (const item of list(station.equipment, station.id + '.equipment', true)) words(item, station.id + '.equipment');
    for (const step of indexRows(station.steps, 'id', station.id + '.steps').values()) {
      const label = station.id + '/' + step.id;
      supportedKeys(step, ['id', 'requirements', 'action', 'check', 'records', 'recordNote', 'fieldMap'], label);
      fields(step, ['action', 'check'], label);
      links(step.requirements, reqs, label + '.requirements');
      step.requirements.forEach(id => covered.add(id));
      links(step.records, dataFields, label + '.records', true);
      if (!step.records.length || step.recordNote !== undefined) words(step.recordNote, label + '.recordNote');
      if (step.requirements.length > 1 && step.records.length > 1) {
        check(step.fieldMap !== undefined, label + ' 涉及多项要求和多列，请用 fieldMap 明确各项记录');
      }
      if (step.fieldMap !== undefined) {
        supportedKeys(step.fieldMap, step.requirements, label + '.fieldMap');
        const allowed = new Set(step.records);
        const mapped = new Set();
        for (const id of step.requirements) {
          const subset = step.fieldMap[id];
          links(subset, allowed, label + '.fieldMap.' + id, true);
          if (!subset.length) words(step.recordNote, label + '.recordNote');
          subset.forEach(field => mapped.add(field));
        }
        check(mapped.size === allowed.size, label + ' 存在未分配给任何需求的记录字段');
      }
    }
    checkStationMarks(station, legend, sources);
  }
  for (const req of reqs.values()) check(covered.has(req.id) || req.issue, req.id + ' 尚未分配到 TSS 步骤或登记待确认项');
}

module.exports = { validate };
