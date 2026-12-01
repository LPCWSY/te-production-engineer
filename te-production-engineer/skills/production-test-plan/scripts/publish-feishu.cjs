const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { buildPageBlocks, buildLegacyPageBlocks } = require('./feishu-page.cjs');
const { verifyDelivery, blockSignature } = require('./feishu-verify.cjs');

const manifestName = '.te-build.json';
const receiptName = 'feishu-release.json';
const maxUpload = 20 * 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');

async function jsonFile(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function saveJson(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(tmp, file);
  } finally { await fs.rm(tmp, { force: true }); }
}

function deliverables(plan) {
  return ['PLTS.docx', ...plan.stations.map(station => 'TSS/' + station.id + '.docx'),
    'schema.sql', '数据库定义.xlsx'];
}

async function snapshot(plan, dir) {
  const files = [];
  const root = await fs.realpath(dir);
  for (const name of deliverables(plan)) {
    const expected = path.resolve(root, name);
    if (path.relative(expected, await fs.realpath(expected)) !== '') throw new Error('交付物不能链接到其他路径 ' + name);
    const stat = await fs.stat(expected);
    if (!stat.isFile()) throw new Error('缺少交付文件 ' + name);
    files.push({ path: name, bytes: stat.size, sha256: hash(await fs.readFile(expected)) });
  }
  return { format: 1, planHash: hash(JSON.stringify(plan)), files };
}

async function recordBuild(plan, dir) {
  await saveJson(path.join(dir, manifestName), await snapshot(plan, dir));
}

// An OS-owned local socket serializes re-entry; Windows releases the named pipe on exit.
async function withReleaseLock(dir, run) {
  const canonical = await fs.realpath(dir);
  const id = hash(process.platform === 'win32' ? canonical.toLowerCase() : canonical).slice(0, 28);
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\te-feishu-' + id :
    process.platform === 'linux' ? '\0te-feishu-' + id : path.join(os.tmpdir(), 'te-fs-' + id);
  const lock = net.createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once('error', error => reject(error.code === 'EADDRINUSE' ? new Error('此目录已有飞书发布进程') : error));
    lock.listen(address, resolve);
  });
  try { return await run(); }
  finally { await new Promise(resolve => lock.close(resolve)); }
}

function boardProfile(nodes) {
  const labels = new Map(nodes.map(node => [node.id, node.text?.text || '']));
  return nodes.map(node => {
    const connector = node.connector;
    const route = connector ? [
      labels.get(connector.start?.attached_object?.id),
      labels.get(connector.end?.attached_object?.id),
      (connector.captions?.data ?? []).map(caption => caption.text || ''),
    ] : [];
    return JSON.stringify([node.type, node.text?.text || '', route]);
  }).sort();
}

async function finishBoard(client, page, diagram, state, save) {
  const board = (await client.listChildren(page.token)).find(block => block.block_type === 43)?.board?.token;
  if (!board || (state.board && state.board.token !== board)) {
    throw new Error('飞书首页画板缺失或已更换，请核对 ' + page.url);
  }
  const diagramHash = hash(JSON.stringify(diagram));
  if (!state.board) {
    state.board = { token: board, clientToken: randomUUID(), diagramHash };
    await save();
  }
  if (state.board.diagramHash !== diagramHash) throw new Error('发布中的画板内容已变更，请核对原修订 ' + page.url);
  const expected = JSON.stringify(boardProfile(diagram.nodes));
  const matches = nodes => JSON.stringify(boardProfile(nodes)) === expected;
  let nodes = await client.listBoardNodes(board);
  if (!nodes.length && !state.board.verifiedAt) {
    await client.createBoardDiagram(board, diagram, state.board.clientToken);
    for (const pause of [0, 600, 1500]) {
      if (pause) await delay(pause);
      nodes = await client.listBoardNodes(board);
      if (matches(nodes)) break;
    }
  }
  if (!matches(nodes)) throw new Error('飞书画板中的节点或标签与工站方案不一致，请核对 ' + page.url);
  state.board.nodeCount = nodes.length;
  state.board.verifiedAt = new Date().toISOString();
  await save();
}

async function publish(plan, dir, settings, client, { retryMissing = false } = {}) {
  return withReleaseLock(dir, async () => {
    let built;
    try { built = await jsonFile(path.join(dir, manifestName)); }
    catch { throw new Error('缺少有效生成清单，请用当前方案在新的输出目录重新生成'); }
    const actual = await snapshot(plan, dir);
    if (JSON.stringify(built) !== JSON.stringify(actual)) throw new Error('方案或交付文件已变更，请生成新修订后发布');
    if (built.files.some(f => f.bytes === 0 || f.bytes > maxUpload)) {
      throw new Error('飞书普通上传支持 1 字节至 20 MiB 的单文件；请调整交付物后重新生成');
    }
    const target = { appId: settings.appId, origin: settings.origin, folderToken: settings.parentToken };
    const buildHash = hash(JSON.stringify(built));
    const receipt = path.join(dir, receiptName);
    let state;
    try { state = await jsonFile(receipt); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { format: 1, buildHash, target, status: 'publishing', pageVersion: 2, objects: {}, files: [], written: 0 };
      await saveJson(receipt, state);
    }
    if (state.format !== 1 || state.buildHash !== buildHash || JSON.stringify(state.target) !== JSON.stringify(target)) {
      throw new Error('已有发布回执与本次产物或目标目录不同，请使用独立输出目录');
    }
    if (state.status === 'complete' && state.verifiedAt) return state;
    const save = () => saveJson(receipt, state);
    const useNativeFlow = state.pageVersion === 2 && Boolean(plan.routes?.length);
    const diagram = useNativeFlow ? await require('./feishu-board.cjs').buildNativeFlow(plan) : null;
    async function ensure(key, parent, name, type, create) {
      if (Object.hasOwn(state.objects, key)) return state.objects[key];
      const pending = state.pending?.key === key;
      if (state.pending && !pending) throw new Error('上次发布进度与本次操作顺序不一致');
      const lookup = async () => (await client.listFolder(parent)).filter(obj => obj.name === name);
      let matches = await lookup();
      if (pending && !matches.length) {
        for (const pause of [600, 1500]) {
          await delay(pause);
          matches = await lookup();
          if (matches.length) break;
        }
        if (!matches.length && !retryMissing) {
          throw new Error('上次写入结果未知。请在 ' + settings.origin + '/drive/folder/' + parent +
            ' 核对“' + name + '”。确认云端确实缺失后，以 --feishu-retry-missing 重试该项。');
        }
        retryMissing = false;
      }
      if (matches.length && (!pending || matches.length > 1 || matches[0].type !== type)) {
        throw new Error('目标已有同名内容，请核对现有飞书版本或另用修订号：' + name);
      }
      if (!pending) {
        state.pending = { key, name };
        await save(); // persist intent before any non-idempotent cloud write
      }
      let obj = matches[0];
      if (!obj) {
        try { obj = await create(); }
        catch (error) {
          if ([400, 401, 403, 404, 413, 429].includes(error.status) ||
              (error.status === 200 && Number.isInteger(error.code) && error.code !== 0)) {
            delete state.pending; // Feishu explicitly rejected the operation.
            await save();
          }
          throw error;
        }
      }
      if (!obj || !/^[A-Za-z0-9_-]+$/.test(obj.token)) throw new Error('飞书响应缺少有效对象标识');
      const segment = type === 'folder' ? 'drive/folder' : type;
      state.objects[key] = { token: obj.token, url: settings.origin + '/' + segment + '/' + obj.token };
      delete state.pending;
      await save();
      return state.objects[key];
    }
    const title = plan.project.name + ' · ' + plan.project.revision;
    const root = await ensure('root', settings.parentToken, title, 'folder',
      () => client.createFolder(settings.parentToken, title));
    const tss = await ensure('tss', root.token, 'TSS', 'folder', () => client.createFolder(root.token, 'TSS'));
    const links = [];
    for (const item of built.files) {
      const parent = item.path.startsWith('TSS/') ? tss.token : root.token;
      const filename = path.posix.basename(item.path);
      const obj = await ensure('file:' + item.path, parent, filename, 'file', async () => {
        const bytes = await fs.readFile(path.join(dir, item.path));
        if (hash(bytes) !== item.sha256) throw new Error('发布时发现交付物已变更 ' + item.path);
        return client.uploadFile(parent, filename, bytes);
      });
      links.push({ path: item.path, url: obj.url, token: obj.token });
    }
    const pageName = title + ' · 产测方案';
    const page = await ensure('home', root.token, pageName, 'docx', () => client.createDocument(root.token, pageName));
    const blocks = state.pageVersion === 2
      ? buildPageBlocks(plan, links, { nativeFlow: useNativeFlow })
      : buildLegacyPageBlocks(plan, links);
    if (state.batch || (state.written && state.written < blocks.length)) {
      // A crash may land between the remote write and the local checkpoint. Read before retry.
      const remote = (await client.listChildren(page.token)).map(blockSignature);
      if (remote.length && remote[0][0] === 2 && remote[0][1]?.length === 0) remote.shift();
      const end = state.batch?.end ?? state.written;
      const prefixMatches = (remote.length === state.written || remote.length === end) &&
        remote.every((block, i) => blocks[i] && JSON.stringify(block) === JSON.stringify(blockSignature(blocks[i])));
      if (!prefixMatches) throw new Error('飞书首页内容与待续传版本不同，请核对已有首页 ' + page.url);
      if (state.batch && remote.length === end) {
        state.written = end;
        delete state.batch;
        await save();
      }
    }
    while (state.written < blocks.length) {
      if (!state.batch) {
        state.batch = { token: randomUUID(), end: Math.min(blocks.length, state.written + 50) };
        await save();
      }
      await client.appendBlocks(page.token, blocks.slice(state.written, state.batch.end), state.batch.token);
      state.written = state.batch.end;
      delete state.batch;
      await save();
    }
    await verifyDelivery(client, { root, tss, page, files: links, blocks });
    if (diagram) await finishBoard(client, page, diagram, state, save);
    Object.assign(state, {
      status: 'complete', homeUrl: page.url, folderUrl: root.url,
      files: links.map(({ path, url }) => ({ path, url })), verifiedAt: new Date().toISOString(),
    });
    await save();
    return state;
  });
}

module.exports = { recordBuild, publish };
