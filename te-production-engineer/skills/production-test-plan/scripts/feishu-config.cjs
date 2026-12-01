const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

function destination(cfg) {
  if (typeof cfg?.appId !== 'string' || !/^cli_[A-Za-z0-9]+$/.test(cfg.appId)) throw new Error('请配置自建应用 App ID 和飞书云盘目录，详见 references/feishu.md');
  let folder;
  try { folder = new URL(cfg.folderUrl); } catch { throw new Error('请提供飞书云盘文件夹链接'); }
  const match = /^\/drive\/folder\/([A-Za-z0-9]+)\/?$/.exec(folder.pathname);
  if (folder.protocol !== 'https:' || !/(^|\.)feishu\.cn$/.test(folder.hostname) ||
      folder.port || folder.username || folder.password || !match) {
    throw new Error('目标地址必须是飞书 /drive/folder/ 云盘文件夹链接');
  }
  return { appId: cfg.appId, parentToken: match[1], origin: folder.origin };
}

async function readJson(filename) {
  return JSON.parse((await fs.readFile(filename, 'utf8')).replace(/^\uFEFF/, ''));
}

async function optionalJson(filename, message) {
  try { return await readJson(filename); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error(message);
  }
}

function localStore(env) {
  if (process.platform !== 'win32' || !env.LOCALAPPDATA || !path.isAbsolute(env.LOCALAPPDATA)) return undefined;
  return path.join(env.LOCALAPPDATA, 'TEProductionEngineer', 'feishu');
}

async function projectDestination(directory, cfg, store) {
  const settings = destination(cfg);
  const unbound = '请在当前项目目录运行 setup-feishu.ps1，将本机、飞书应用与目标文件夹绑定后发布。';
  if (!store) throw new Error(unbound);
  const projectKey = directory.replace(/\\+$/, '').replace(/[A-Z]/g, c => c.toLowerCase());
  const hash = createHash('sha256').update(projectKey).digest('hex');
  const binding = await optionalJson(path.join(store, 'project-' + hash + '.json'), unbound);
  if (!binding) throw new Error(unbound);
  const expected = destination(binding);
  if (binding.projectDirectory !== projectKey || settings.appId !== expected.appId ||
      settings.origin !== expected.origin || settings.parentToken !== expected.parentToken) throw new Error(unbound);
  return settings;
}

async function configFor(source, explicit = false, env = process.env, folderUrl) {
  if (explicit && env.FEISHU_APP_ID && (folderUrl ?? env.FEISHU_FOLDER_URL) && env.FEISHU_APP_SECRET) {
    return destination({ appId: env.FEISHU_APP_ID, folderUrl: folderUrl ?? env.FEISHU_FOLDER_URL });
  }
  const directory = path.dirname(path.resolve(source));
  const store = localStore(env);
  const project = await optionalJson(path.join(directory, '.te-feishu.json'), '无法读取方案旁的 .te-feishu.json，请检查配置格式');
  if (project !== undefined) {
    const settings = await projectDestination(directory, project, store);
    return folderUrl === undefined ? settings : destination({ appId: settings.appId, folderUrl });
  }
  if (!explicit) return null;
  const connection = store && await optionalJson(path.join(store, 'default.json'), '本机飞书连接无法读取，请重新运行 setup-feishu.ps1');
  if (!connection) {
    throw new Error('请运行 setup-feishu.ps1 配置本机飞书连接，或配齐 FEISHU_APP_ID、FEISHU_FOLDER_URL 和 FEISHU_APP_SECRET。');
  }
  return destination({ appId: connection.appId, folderUrl: folderUrl ?? connection.folderUrl });
}

async function appSecret(appId, env = process.env) {
  if (typeof appId !== 'string' || !/^cli_[A-Za-z0-9]+$/.test(appId)) throw new Error('飞书 App ID 无效');
  if (env.FEISHU_APP_SECRET && env.FEISHU_APP_ID === appId) return env.FEISHU_APP_SECRET;
  const help = '请运行 setup-feishu.ps1 在本机保存密钥，或配套设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET。';
  if (process.platform !== 'win32') throw new Error(help);
  // PowerShell handles DPAPI with the Windows account that ran the setup script.
  const command = [
    "$ErrorActionPreference='Stop'",
    "[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)",
    "$p=Join-Path $env:LOCALAPPDATA ('TEProductionEngineer/feishu/'+$env:TE_AUTH_APP_ID+'.dpapi')",
    "$secure=ConvertTo-SecureString ([System.IO.File]::ReadAllText($p))",
    "try { [Console]::Write(([System.Net.NetworkCredential]::new('', $secure)).Password) } finally { $secure.Dispose() }",
  ].join('; ');
  try {
    const psHome = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
    const { stdout } = await exec(path.join(psHome, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true, env: { ...env, PSModulePath: path.join(psHome, 'Modules'), TE_AUTH_APP_ID: appId }, timeout: 12000,
    });
    if (stdout) return stdout;
  } catch { /* Avoid logging PowerShell output and any credential material. */ }
  throw new Error(help);
}

module.exports = { configFor, appSecret };
