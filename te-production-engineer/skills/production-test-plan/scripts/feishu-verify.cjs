'use strict';
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// Feishu may split runs or return link.url in URL-encoded form. Preserve
// both the visible text and the link attached to each part of that text.
function blockSignature(block) {
  const content = Object.values(block).find(part => Array.isArray(part?.elements));
  const runs = [];
  for (const element of content?.elements ?? []) {
    const run = element.text_run;
    if (!run) return [block.block_type, null];
    if (!run.content) continue;
    let url = run.text_element_style?.link?.url || '';
    if (/^https?%3a/i.test(url)) { try { url = decodeURIComponent(url); } catch {} }
    if (runs.length && runs.at(-1)[0] === url) runs.at(-1)[1] += run.content;
    else runs.push([url, run.content]);
  }
  return [block.block_type, runs];
}

async function verifyRead(label, read, mismatch) {
  let reason;
  for (const pause of [0, 600, 1500]) {
    if (pause) await delay(pause);
    let rows;
    try {
      rows = await read();
    } catch (error) {
      // Error bodies can echo request data. Surface only numeric diagnostics.
      const status = Number.isSafeInteger(error?.status) ? error.status : 0;
      const code = Number.isSafeInteger(error?.code) ? error.code : '无';
      const detail = label + '读取失败（HTTP ' + (status || '无响应') + '，飞书代码 ' + code + '）';
      if (status !== 404) throw new Error(detail + '，请核对应用权限、目录授权和连接。');
      reason = detail;
      continue;
    }
    if (!Array.isArray(rows)) throw new Error(label + '读取结果缺少列表。');
    reason = mismatch(rows);
    if (!reason) return;
  }
  throw new Error('飞书交付核对未通过，' + reason);
}

function missingEntry(rows, entries) {
  for (const entry of entries) {
    const found = rows.some(row => row.type === entry.type && row.token === entry.token &&
      (entry.name === undefined || row.name === entry.name));
    if (!found) return entry.location + ' 的名称、类型或对象标识与发布清单不符。';
  }
}

async function verifyDelivery(client, { root, tss, page, files, blocks }) {
  const rootEntries = [
    { token: tss.token, name: 'TSS', type: 'folder', location: '版本目录中的 TSS 文件夹' },
    { token: page.token, type: 'docx', location: '版本目录中的方案首页' }
  ];
  const stationEntries = [];
  for (const file of files) {
    const name = file.path.replaceAll('\\', '/');
    const entries = name.startsWith('TSS/') ? stationEntries : rootEntries;
    entries.push({ token: file.token, type: 'file', name: path.posix.basename(name), location: name });
  }
  await verifyRead('版本目录', () => client.listFolder(root.token), rows => missingEntry(rows, rootEntries));
  await verifyRead('TSS 文件夹', () => client.listFolder(tss.token), rows => missingEntry(rows, stationEntries));

  const expected = blocks.map(blockSignature);
  const expectedLinks = new Set(expected.flatMap(([, runs]) => (runs ?? []).map(([url]) => url)));
  for (const file of files) {
    if (!expectedLinks.has(file.url)) throw new Error('方案首页交付清单缺少附件链接 ' + file.path);
  }
  await verifyRead('方案首页正文', () => client.listChildren(page.token), rows => {
    const actual = rows.map(blockSignature);
    // Some newly created docs contain one leading, empty, platform-created paragraph.
    if (actual.length === expected.length + 1 && actual[0][0] === 2 && actual[0][1]?.length === 0) actual.shift();
    if (actual.length !== expected.length) {
      return '首页预期 ' + expected.length + ' 个正文块，实际 ' + actual.length + ' 个。';
    }
    const changed = expected.findIndex((sig, i) => JSON.stringify(sig) !== JSON.stringify(actual[i]));
    if (changed >= 0) return '首页第 ' + (changed + 1) + ' 个正文块的类型、文字或附件链接不同。';
  });
  return { fileCount: files.length, blockCount: blocks.length };
}

module.exports = { verifyDelivery, blockSignature };
