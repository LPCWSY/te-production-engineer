# 将产测交付物放入飞书

新版飞书首页用标题大纲组织工站流程、逐站 TSS、要求与数据追溯、待确认项和交付原件。提供工站路由的方案会在“工站流程”小节插入原生画板，工站、数据角标和带条件的连线在飞书可分别查看和编辑，图中的线号对应正文的路线索引。Word 大纲继续包含离线流程图。

每次按用户指定的资料或项目目录开展工作，未提供路径时使用本次工作目录。发布飞书时可复用当前 Windows 用户已验证的连接与默认云盘文件夹，也可为本次指定其他获授权的目标。发布器会在目标下建立项目版本文件夹及飞书原生项目首页，并上传 `PLTS.docx`、各站 TSS Word、`schema.sql` 和 `数据库定义.xlsx`。原始客户资料保存在本地。由文件夹负责人决定评审成员和编辑权限。

## 准备应用和文件夹

1. 在飞书开放平台创建企业自建应用，从“凭证与基础信息”取得 App ID 与 App Secret。发布器用它们取得限时有效的应用身份凭证 `tenant_access_token`。App Secret 仅在执行发布的受信任本机或服务端配置。请勿把它贴到聊天、命令参数、项目 JSON、日志或插件包中。[飞书开发者后台](https://open.feishu.cn/app) · [企业自建应用访问凭证](https://open.feishu.cn/document/server-docs/api-call-guide/calling-process/get-access-token)
2. 在应用的“权限管理”里选择**应用身份权限**。按下表勾选实际使用的能力。后台若显示“待发布”，到“版本管理与发布”创建版本，核对版本说明、可用范围和权限后提交，由企业管理员按租户流程审核。以权限已生效的应用版本做上线验证。[申请 API 权限](https://open.feishu.cn/document/ukTMukTMukTM/uQjN3QjL0YzN04CN2cDN)
3. 为应用授权目标文件夹。若文件夹位于个人云盘，在应用中启用“机器人”能力。到**同一租户的内部项目群**添加这款已发布应用的机器人，按应用名称和应用信息核对身份。由文件夹所有者在云盘中将目标文件夹分享给该群，设置为**可编辑**。如果群中已有同名机器人，先核对它对应的正是本次 App ID。应用接口权限和目标目录的协作权限分别生效。[云空间常见问题，第 2 项](https://open.feishu.cn/document/server-docs/docs/drive-v1/faq)
4. 在浏览器中打开云盘目标文件夹。形如 `https://<租户>.feishu.cn/drive/folder/<folder_token>` 的地址中，最后一个路径段标识文件夹。若手上的链接含 `/wiki/`、`/docx/` 或 `/base/`，请回到云盘复制目标文件夹地址。知识库节点、文档和多维表格各有独立的资源标识。[云文档资源模型](https://open.feishu.cn/document/server-docs/docs/docs-overview) · [获取文件夹标识](https://open.feishu.cn/document/server-docs/docs/drive-v1/faq)

| 发布动作 | 建议申请的应用身份权限 | 官方接口 |
| --- | --- | --- |
| 分页核对目标文件夹与既有成果 | `space:document:retrieve` 获取云空间文件夹下的云文档清单 | [获取文件夹中的文件清单](https://open.feishu.cn/document/server-docs/docs/drive-v1/folder/list) |
| 新建本次项目版本的文件夹 | `space:folder:create` 创建云空间文件夹 | [新建文件夹](https://open.feishu.cn/document/server-docs/docs/drive-v1/folder/create_folder) |
| 上传交付原件 | `drive:file:upload` 上传文件 | [上传文件](https://open.feishu.cn/document/server-docs/docs/drive-v1/upload/upload_all) |
| 写入并核对原生流程图 | `board:whiteboard:node:create` 和 `board:whiteboard:node:read` | [创建画板节点](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/whiteboard-node/create) · [查看画板节点](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/whiteboard-node/list) |
| 创建原生项目首页、写入内容及读取首页子块核对进度 | `docx:document` 创建及编辑新版文档，覆盖这三项操作 | [创建文档](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document/create) · [创建文档块](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/document-docx/docx-v1/document-block-children/create) · [获取所有子块](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/document-docx/docx-v1/document-block-children/get) |

## 本机连接与项目专属自动发布

在 PowerShell 中把 `$skillDir` 指向本插件的 `skills/production-test-plan`，把 `$projectDir` 指向本次方案 JSON 所在目录。已有本机连接时直接使用下节的命令。首次配置或更换连接时，从隐藏输入提示录入 App Secret，脚本用 Windows DPAPI 按当前用户保护。以下地址与 App ID 均为示意。

```powershell
$setup = Join-Path $skillDir 'scripts/setup-feishu.ps1'

# 保存当前 Windows 用户的可复用连接，其他项目可在显式发布时使用
& $setup -FolderUrl 'https://<租户>.feishu.cn/drive/folder/<folder_token>' -AppId 'cli_...'

# 仅在需要该项目今后常规生成时自动发布的情况下，使用此方式
& $setup -ProjectDirectory $projectDir -FolderUrl 'https://<租户>.feishu.cn/drive/folder/<项目folder_token>' -AppId 'cli_...'
```

本机连接由当前 Windows 用户复用。项目专属自动发布还会将项目的绝对路径、应用和目标关联起来，在项目目录的 `.te-feishu.json` 保存 App ID 和文件夹链接。项目迁移后若要继续自动发布，为新路径重新绑定。换电脑或 Windows 账户时重新配置本机连接。

## 从本次项目预检、发布或续传

按[生成器说明](build.md)准备 Node 环境。CLI 根据传入方案 JSON 的父目录定位项目，输入和输出都可使用其他目录的完整路径。下列命令按目的选用。

```powershell
$builder = Join-Path $skillDir 'scripts/build.cjs'
$planFile = Join-Path $projectDir 'plan.json'
$releaseDir = Join-Path $projectDir '交付-RevA'

# 只检查本地方案结构
node $builder $planFile --check

# 使用已配置的飞书连接只读检查身份和目录访问
node $builder $planFile --feishu-check

# 常规生成到新目录，仅显式绑定自动发布的项目会同时发布
node $builder $planFile $releaseDir

# 显式发布本次项目；续传时沿用同一输入、输出和目标
node $builder $planFile $releaseDir --feishu
```

本次要发布到另一个已授权的云盘文件夹时，用同一目标链接先预检再发布。若本次只需本地成品，包括已启用自动发布的项目，使用 `node $builder $planFile $releaseDir --local-only`。

```powershell
$folder = 'https://<租户>.feishu.cn/drive/folder/<本次folder_token>'
node $builder $planFile --feishu-check --feishu-folder $folder
node $builder $planFile $releaseDir --feishu --feishu-folder $folder
```

CI 可从流水线凭据存储同时注入 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_FOLDER_URL` 并显式发布。交付目录的 `feishu-release.json` 供续传和查找云端首页。每次续传应使用首次发布的目标。

## 验证与排查

单份交付文件支持 1 字节至 20 MiB。若创建或上传时网络中断，先按原命令续传，发布器会查询已创建的文件或主页正文。若飞书多次查询仍无法确定上次写入结果，会给出待核对的名称和云盘位置；确认该项确实缺失时，将 `--feishu` 换为 `--feishu-retry-missing` 可以重新发送这一项。同修订已有其他同名发布目录时，根据已有回执继续，或给新的内容分配新修订。

真实租户试点已使用新建应用和获授权的云盘文件夹完成发布。更换应用、项目绑定或远端目录时，按下面三个阶段验收。

| 阶段 | 判定与处置 |
| --- | --- |
| 应用身份 | 运行 `--feishu-check`。若获取应用凭证阶段返回平台错误 `21001`，先核对当前使用的应用、租户、凭证及平台返回的错误说明。需要平台协查时提供请求日志标识。 |
| 目标可读 | 若已取得应用凭证，读取目录时仍返回 HTTP `403` / 飞书 `1061004`，核对目标文件夹、应用版本中已生效的清单读取权限、同租户内部群中的应用机器人以及文件夹分享范围。预检通过说明应用可读目标目录，写权限要通过实际创建与上传验证。 |
| 发布验收 | 发布器通过 API 再读云端交付清单，并读取原生首页的内容块，核对每个交付链接的实际目标（href）与对应文件。两项均通过后，回执才记为 `complete`。评审成员的访问范围由文件夹分享设置决定，可由一名预期评审成员打开首页和一份原件确认。 |

本地模拟适合检查清单、请求与续传分支。首次接入其他租户时可先在获授权的测试目录发布虚构样例。记录业务错误码、日志标识和失败阶段，密钥与访问凭证保留在本机。[获取访问凭证](https://open.feishu.cn/document/server-docs/api-call-guide/calling-process/get-access-token) · [云空间权限与日志](https://open.feishu.cn/document/server-docs/docs/docs-overview)
