#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { validate } = require('./model.cjs');
const { configFor, appSecret } = require('./feishu-config.cjs');
const { recordBuild, publish } = require('./publish-feishu.cjs');

async function feishuClient(settings) {
  const { createFeishuClient } = require('./feishu-client.cjs');
  return createFeishuClient({ appId: settings.appId, appSecret: await appSecret(settings.appId) });
}

function identifier(name) {
  const delimiter = String.fromCharCode(96);
  return delimiter + name + delimiter;
}

function identifiers(names) {
  return '(' + names.map(identifier).join(', ') + ')';
}

function sqlLiteral(value) {
  return typeof value === 'number' ? String(value) : "'" + value.replaceAll("'", "''") + "'";
}

function columnDefinition(column) {
  const parts = [identifier(column.name), column.type, column.nullable ? 'NULL' : 'NOT NULL'];
  if (Object.hasOwn(column, 'default')) parts.push('DEFAULT', sqlLiteral(column.default));
  return parts.join(' ');
}

function schemaSql(plan) {
  const statements = ['-- MySQL / InnoDB | Review draft | ' +
    [plan.project.name, plan.project.revision].join(' | ').replace(/[\r\n\u0000-\u001f]+/g, ' ')];
  for (const table of plan.tables) {
    const rows = table.columns.map(columnDefinition);
    rows.push('PRIMARY KEY ' + identifiers(table.primaryKey));
    for (const key of table.indexes) {
      rows.push((key.unique ? 'UNIQUE KEY ' : 'KEY ') + identifier(key.name) + ' ' + identifiers(key.columns));
    }
    statements.push('CREATE TABLE ' + identifier(table.name) + ' (\n  ' + rows.join(',\n  ') +
      '\n) ENGINE=InnoDB DEFAULT CHARACTER SET=utf8mb4;');
  }
  for (const table of plan.tables) {
    for (const fk of table.foreignKeys) {
      statements.push('ALTER TABLE ' + identifier(table.name) + ' ADD FOREIGN KEY ' + identifiers(fk.columns) +
        ' REFERENCES ' + identifier(fk.table) + ' ' + identifiers(fk.references) + ';');
    }
  }
  return statements.join('\n\n') + '\n';
}

async function build(plan, dest) {
  try {
    await fs.lstat(dest);
    throw new Error('输出目录已存在，请使用新修订目录 ' + dest);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const parent = path.dirname(dest);
  await fs.mkdir(parent, { recursive: true });
  const staging = await fs.mkdtemp(path.join(parent, '.te-draft-'));
  try {
    const { writeDocs } = require('./word.cjs');
    const { writeDictionary } = require('./dictionary.cjs');
    await writeDocs(plan, staging);
    await writeDictionary(plan, staging);
    await fs.writeFile(path.join(staging, 'schema.sql'), schemaSql(plan), 'utf8');
    await recordBuild(plan, staging);
    await fs.rename(staging, dest);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      'check': { type: 'boolean' },
      'feishu-check': { type: 'boolean' },
      'feishu': { type: 'boolean' },
      'feishu-retry-missing': { type: 'boolean' },
      'local-only': { type: 'boolean' },
      'feishu-folder': { type: 'string' },
    },
  });
  const [source, out] = positionals;
  const explicit = Boolean(values.feishu || values['feishu-retry-missing']);
  const checkOnly = values.check || values['feishu-check'];
  const folderUrl = values['feishu-folder'];
  const modes = Object.entries(values).filter(([name, value]) => name !== 'feishu-folder' && value).length;
  if (positionals.length !== (checkOnly ? 1 : 2) || modes > 1 ||
      (folderUrl !== undefined && !explicit && !values['feishu-check'])) {
    throw new Error('用法：node build.cjs <plan.json> <输出目录> [--feishu | --local-only]，或 <plan.json> --check / --feishu-check。显式飞书操作可加 --feishu-folder <链接>。');
  }
  if (values['feishu-check']) {
    const settings = await configFor(source, true, process.env, folderUrl);
    const client = await feishuClient(settings);
    await client.listFolder(settings.parentToken);
    console.log('飞书鉴权及目标目录读取已通过 ' + settings.origin + '/drive/folder/' + settings.parentToken);
    return;
  }
  const plan = JSON.parse((await fs.readFile(source, 'utf8')).replace(/^\uFEFF/, ''));
  validate(plan);
  if (!values.check) {
    const dest = path.resolve(out);
    let resume = false;
    if (explicit) {
      try { resume = (await fs.stat(dest)).isDirectory(); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (!resume) await build(plan, dest);
    const settings = values['local-only'] ? null : await configFor(source, explicit, process.env, folderUrl);
    if (settings) {
      console.log('本地交付目录 ' + dest);
      const client = await feishuClient(settings);
      const result = await publish(plan, dest, settings, client, { retryMissing: values['feishu-retry-missing'] });
      console.log('飞书已核对首页和 ' + result.files.length + ' 个交付文件');
      if (result.board?.verifiedAt) console.log('原生工站流程图已核对 ' + result.board.nodeCount + ' 个画板节点');
      console.log('飞书项目首页 ' + result.homeUrl + '\n飞书版本目录 ' + result.folderUrl);
    }
  }
  console.log([plan.requirements.length + ' 条要求', plan.stations.length + ' 个工站', plan.tables.length + ' 张表',
    plan.issues.length + ' 项待确认', values.check ? '结构检查通过' : path.resolve(out)].join(' | '));
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { schemaSql };
