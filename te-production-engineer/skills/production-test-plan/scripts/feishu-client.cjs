'use strict';
const { setTimeout: delay } = require('node:timers/promises');

const API = 'https://open.feishu.cn/open-apis';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_BLOCKS_PER_REQUEST = 50;

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' 不能为空');
  return value;
}

function resourceToken(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('飞书资源标识无效');
  return value;
}

function apiError(action, status, apiCode, write, requestId) {
  // Upstream text bodies and errors may contain echoed credentials or request data.
  const code = Number.isSafeInteger(apiCode) ? apiCode : null;
  let hint = '请核对接口参数及当前应用版本。';
  if (code === 21001) {
    hint = '飞书访问控制策略拒绝签发应用凭证，请由租户管理员核对策略。';
  } else if (action === '读取文件夹' && code === 1061004) {
    hint = '飞书拒绝该应用访问目标文件夹。请核对目标目录是否分享给包含同租户应用机器人的群，并设为可编辑。';
  } else if (status === 401 || code === 99991663 || action === '获取凭证') {
    hint = '请核对自建应用凭证、已发布版本和启用状态。';
  } else if (status === 403 || [1061004, 1061073, 99991672].includes(code)) {
    hint = '请核对应用权限和目标资源的协作者权限。';
  } else if (status === 404 || code === 1061044) {
    hint = '请核对目标资源是否可访问及其标识。';
  } else if (status === 429 || code === 99991400 || code === 1061045) {
    hint = '请稍后再操作，并检查同一应用的并发调用。';
  } else if (!status || status >= 500 || code === null) {
    hint = '请核对网络连接及飞书接口响应。';
  }
  if (write) hint += ' 继续前请核对目标目录或文档里的现有内容。';
  const logId = /^[A-Za-z0-9_-]{8,100}$/.test(requestId ?? '') ? ' 日志 ID ' + requestId : '';
  const error = new Error(action + '失败（HTTP ' + (status || '无响应') + '，飞书代码 ' + (code ?? '无') + '）。' + hint + logId);
  error.status = status;
  error.code = code;
  return error;
}

function resource(type, id, url) {
  const token = resourceToken(id);
  const prefix = { folder: 'drive/folder/', file: 'file/', docx: 'docx/' }[type];
  return { token, url: url || (prefix ? 'https://feishu.cn/' + prefix + token : '') };
}

function createFeishuClient({ appId, appSecret, fetchImpl = globalThis.fetch }) {
  requireText(appId, '飞书应用 ID');
  requireText(appSecret, '飞书应用密钥');
  let credential;
  let renew;
  let nextWrite = 0;
  let lastWrite = Promise.resolve();

  async function request(action, path, { token, json, form, write = false } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    let body = form;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      body = JSON.stringify(json);
    }
    const method = body === undefined ? 'GET' : 'POST';
    let response;
    let payload;
    try {
      response = await fetchImpl(API + path, {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(120000)
      });
      payload = await response.json();
    } catch {
      throw apiError(action, response?.status ?? 0, null, write, response?.headers?.get?.('x-tt-logid'));
    }
    if (!response.ok || payload?.code !== 0) {
      throw apiError(action, response.status, payload?.code, write, response.headers?.get?.('x-tt-logid'));
    }
    return payload;
  }

  async function accessToken() {
    if (credential && Date.now() < credential.refreshAt) return credential.token;
    if (!renew) {
      renew = request('获取凭证', '/auth/v3/tenant_access_token/internal', {
        json: { app_id: appId, app_secret: appSecret }
      }).then(body => {
        if (!body.tenant_access_token || typeof body.tenant_access_token !== 'string' ||
          !Number.isFinite(body.expire) || body.expire <= 0) throw apiError('获取凭证', 200, null, false);
        const lifetime = body.expire * 1000;
        credential = { token: body.tenant_access_token, refreshAt: Date.now() + lifetime - Math.min(60000, lifetime / 2) };
        return credential.token;
      }).finally(() => { renew = undefined; });
    }
    return renew;
  }

  function write(action, path, body, intervalMs) {
    // Folder creation disallows concurrent requests. Serialize writes and
    // respect the stricter limit whenever the endpoint changes.
    const task = lastWrite.then(async () => {
      const token = await accessToken();
      const wait = nextWrite - Date.now();
      if (wait > 0) await delay(wait);
      nextWrite = Date.now() + intervalMs;
      const payload = await request(action, path, { ...body, token, write: true });
      if (!payload.data) throw apiError(action, 200, null, true);
      return payload.data;
    });
    lastWrite = task.catch(() => {});
    return task;
  }

  async function pages(action, path, query, key, pageTokenKey) {
    const rows = [];
    const seen = new Set();
    for (;;) {
      const { data } = await request(action, path + '?' + query.toString(), { token: await accessToken() });
      if (!Array.isArray(data?.[key]) || typeof data.has_more !== 'boolean') throw apiError(action, 200, null, false);
      rows.push(...data[key]);
      if (!data.has_more) return rows;
      const next = data[pageTokenKey];
      if (typeof next !== 'string' || !next || seen.has(next)) throw apiError(action, 200, null, false);
      seen.add(next);
      query.set('page_token', next);
    }
  }

  function childrenPath(id) {
    const token = resourceToken(id);
    return '/docx/v1/documents/' + token + '/blocks/' + token + '/children';
  }

  return {
    async listFolder(parentToken) {
      const query = new URLSearchParams({ folder_token: resourceToken(parentToken), page_size: '200' });
      const rows = await pages('读取文件夹', '/drive/v1/files', query, 'files', 'next_page_token');
      return rows.map(f => ({ ...resource(f.type, f.token, f.url), name: f.name, type: f.type }));
    },
    async createFolder(parentToken, name) {
      requireText(name, '文件夹名称');
      if (Buffer.byteLength(name) > 256) throw new Error('文件夹名称最多为 256 个 UTF-8 字节');
      const data = await write('创建文件夹', '/drive/v1/files/create_folder',
        { json: { name, folder_token: resourceToken(parentToken) } }, 210);
      if (!data.token) throw apiError('创建文件夹', 200, null, true);
      return resource('folder', data.token, data.url);
    },
    async uploadFile(parentToken, name, bytes) {
      requireText(name, '文件名');
      if ([...name].length > 250) throw new Error('文件名最多为 250 个字符');
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_UPLOAD_BYTES) {
        throw new Error('单次上传文件需为 1 至 20971520 字节的 Buffer 或 Uint8Array');
      }
      const form = new FormData();
      form.set('file_name', name);
      form.set('parent_type', 'explorer');
      form.set('parent_node', resourceToken(parentToken));
      form.set('size', String(bytes.byteLength));
      form.set('file', new Blob([bytes]), name);
      const data = await write('上传原件', '/drive/v1/files/upload_all', { form }, 210);
      if (!data.file_token) throw apiError('上传原件', 200, null, true);
      return resource('file', data.file_token);
    },
    async createDocument(parentToken, title) {
      requireText(title, '文档标题');
      if ([...title].length > 800) throw new Error('文档标题最多为 800 个字符');
      const data = await write('创建文档', '/docx/v1/documents',
        { json: { title, folder_token: resourceToken(parentToken) } }, 345);
      if (!data.document?.document_id) throw apiError('创建文档', 200, null, true);
      return resource('docx', data.document.document_id);
    },
    async appendBlocks(documentToken, blocks, clientToken) {
      if (!Array.isArray(blocks) || !blocks.length || blocks.length > MAX_BLOCKS_PER_REQUEST) {
        throw new Error('追加正文每次需提供 1 至 50 个飞书文档块');
      }
      const query = new URLSearchParams({ document_revision_id: '-1' });
      if (clientToken !== undefined) query.set('client_token', requireText(clientToken, '文档块幂等标识'));
      const data = await write('追加文档块', childrenPath(documentToken) + '?' + query.toString(),
        { json: { children: blocks, index: -1 } }, 345);
      if (!Array.isArray(data.children) || data.children.length !== blocks.length || data.children.some(child => !child?.block_id)) {
        throw apiError('追加文档块', 200, null, true);
      }
      return { blockIds: data.children.map(child => child.block_id) };
    },
    async createBoardDiagram(boardToken, diagram, idempotencyKey) {
      if (!Array.isArray(diagram?.nodes) || diagram.nodes.length < 1 || diagram.nodes.length > 3000) {
        throw new Error('单批原生画板需包含 1 至 3000 个节点');
      }
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 10 || idempotencyKey.length > 64) {
        throw new Error('画板写入需要 10 至 64 个字符的幂等标识');
      }
      const query = new URLSearchParams({ client_token: idempotencyKey });
      const url = '/board/v1/whiteboards/' + resourceToken(boardToken) + '/nodes?' + query;
      const data = await write('创建画板节点', url, { json: { nodes: diagram.nodes } }, 210);
      if (!Array.isArray(data.ids) || data.ids.length !== diagram.nodes.length || data.ids.some(id => typeof id !== 'string' || !id)) {
        throw apiError('创建画板节点', 200, null, true);
      }
      return { nodeIds: data.ids };
    },
    async listBoardNodes(boardToken) {
      const url = '/board/v1/whiteboards/' + resourceToken(boardToken) + '/nodes';
      const { data } = await request('读取画板节点', url, { token: await accessToken() });
      const nodes = data?.nodes ?? [];
      if (!Array.isArray(nodes)) throw apiError('读取画板节点', 200, null, false);
      return nodes;
    },
    listChildren(documentToken) {
      const query = new URLSearchParams({ page_size: '500', document_revision_id: '-1' });
      return pages('读取文档块', childrenPath(documentToken), query, 'items', 'page_token');
    }
  };
}

module.exports = { createFeishuClient, MAX_UPLOAD_BYTES, MAX_BLOCKS_PER_REQUEST };
