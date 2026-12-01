# 用飞书官方 CLI 评审产测方案

评审时从已发布版本的项目首页进入，用评审成员身份读取目录、条款和原生流程图，再将已确认的变更落实到本次项目的方案源文件。下面的步骤可选。生成本地四类交付物和通过插件发布的命令见[生成器说明](build.md)与[飞书发布说明](feishu.md)。

## 本机准备与身份

已有 CLI 时先用 `lark-cli --version` 核对版本。新机器可在本机终端安装官方 CLI 与配套 Skills。优先使用 `lark-shared` 处理身份、`lark-doc` 读取正文、`lark-whiteboard` 读取画板；需要列出版本文件夹时再用 `lark-drive`。[飞书官方安装说明](https://github.com/larksuite/cli/blob/main/README.zh.md)

```powershell
npm install -g @larksuite/cli
npx skills add larksuite/cli -g
lark-cli skills read lark-doc
```

**评审者**使用 `--as user`，凭本人已有的资源访问权限读取。首次使用时在本机运行 `lark-cli config init`，选择组织允许的应用，再按实际操作申请以下用户身份权限，由用户在飞书官方授权页面确认。**应用自查**使用 `--as bot` 检查已授权给应用的资源；可访问范围取决于应用身份权限及资源分享设置。验收评审者能否打开文件时使用其用户身份。密钥仅在受信任机器配置，聊天、方案 JSON 和评审记录中均无需填写。[官方身份与授权](https://github.com/larksuite/cli/blob/main/skills/lark-shared/references/lark-shared-identity-and-permissions.md)

| 要执行的操作 | 用户身份只读权限 |
| --- | --- |
| 读取项目首页目录与章节 | `docx:document:readonly`。[读取文档](https://github.com/larksuite/cli/blob/v1.0.100/shortcuts/doc/docs_fetch.go) |
| 查看原生画板的节点及连线 | `board:whiteboard:node:read`。[查看画板节点](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/whiteboard-node/list) |
| 另行列出该版本云盘文件夹中的原件 | `space:document:retrieve`。[获取文件夹中的文件清单](https://open.feishu.cn/document/server-docs/docs/drive-v1/folder/list) |

例如，仅需评审首页与流程图时，在本机终端按下列范围登录。若租户提示缺少权限，核对对应应用已开通的**用户身份权限**以及评审成员能否在飞书中打开该文档。读取工程方案只需本表中与当前操作有关的权限，会议类 `vc:*` 不在此范围。

```powershell
lark-cli auth login --scope 'docx:document:readonly board:whiteboard:node:read'
```

## 读目录、工站章节和流程图

1. 从用户给出的本次项目目录或交付回执 `feishu-release.json` 找到目标版本的 `homeUrl`。使用返回的标题块 ID 展开“工站流程”“工站规格”或“条款追溯”章节。已知项目首页地址时可跳过云盘文件查询。[官方文档读取指引](https://github.com/larksuite/cli/blob/main/skills/lark-doc/references/lark-doc-fetch.md)

   ```powershell
   $docUrl = 'https://<租户>.feishu.cn/docx/<文档标识>'
   lark-cli docs +fetch --as user --doc $docUrl --scope outline --max-depth 3 --detail with-ids
   lark-cli docs +fetch --as user --doc $docUrl --scope section --start-block-id '<流程章节标题块ID>' --detail full
   ```

2. 从章节中的 `whiteboard` 或同一响应的 `reference_map` 取得该画板的 token。如果增强读取失败或要求与评审无关的权限，可改读 Docx 的块列表，用标题定位工站流程、从 `block_type=43` 的块读取 `board.token`。此处使用原生首页 `/docx/` 后的文档标识。[获取文档所有块](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/document-docx/docx-v1/document-block/list)

   ```powershell
   $docId = '<原生文档标识>'
   lark-cli api GET "/open-apis/docx/v1/documents/$docId/blocks" --as user --page-all --page-limit 0
   ```

3. 用画板 token 导出原始节点。检查连线端点、方向、条件与各站角标，对照 PLTS 的路由表和 TSS 对应步骤。云盘文件夹清单可用 `lark-cli drive files list --as user --folder-token '<版本文件夹标识>' --page-all` 获取，子文件夹按其自身标识查询。[画板导出指引](https://github.com/larksuite/cli/blob/main/skills/lark-whiteboard/references/lark-whiteboard-export.md)

   ```powershell
   lark-cli whiteboard +export --as user --whiteboard-token '<画板标识>' --output-type raw
   ```

   DEMO-B 在本机使用官方 CLI 1.0.100 和用户身份读通了文档目录与原生画板。该示例返回 19 个节点，其中 5 个为连线。评审其他版本时，按该版实际工站、路由和数据标记核对。

## 将评审结论落实到方案源文件

记录线上文档修订 `revision_id`、工站 ID、条款或步骤 ID，以及有分歧的连线、记录字段或判据。回到用户本次指定的工程目录，按交付回执和项目修订号定位生成该版的 `plan.json` 与原始依据。比如已批准新增一条失败隔离分支时，同步更新 `routes` 的去向、条件、来源，核对工站 `failure`、步骤故障码及采集字段。证据不足时在 `issues` 保留影响和待办。

为已确认的修改建立新修订，先运行本地 `--check`，再生成新的 PLTS、TSS、DDL 和定义簿。需要发布时按本次选定的目标发布新版本，保留旧回执。重新读取新版首页、流程端点和受影响的条款，核对评审决定已反映在云端与本地交付中。
