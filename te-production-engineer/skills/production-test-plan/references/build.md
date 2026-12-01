# 标准评审稿的生成方法

从当前项目资料整理一份 UTF-8 JSON，放在工程输出区，保留作后续变更输入。完整的[双站样例](../examples/bench.json)包含字段及关联的实际写法。样例中的 DUT、来源、判据和故障码均为虚构。

| 对象 | 内容 |
| --- | --- |
| project | name、revision、scope。scope 说明对象、阶段、产品变体和基线选择。 |
| sources | 每条用 id、ref。ref 写全资料名称、文号、版次、准确章节及影响判定的条件。工程提案写明提案身份。 |
| requirements | id、title、criterion、sources，可选 issue。criterion 含适用条件、单位和边界关系，sources 列来源 ID。工站分配仍待确认时，issue 引用有效问题编号，保留这项要求并显示覆盖缺口。 |
| stations | id、title、purpose、equipment、entry、exit、failure、steps。把设备设置、通道与精度要求写进 equipment 或 action。站级失败策略和具体步骤中的异常分支保持一致。 |
| routes（可选） | 每条用 from、to、condition、source。可选 label 供图中显示简短判定词，流转对照表保留 condition 全文。from 填 START 或站号，to 填站号或终点 END、HOLD、REVIEW。每站均需可从 START 到达，并能通向某个终点。condition 写通行条件或适用变体，source 引用来源 ID。分支、汇合、获准的返修路径各占一条边。无路由资料时省略 routes，只绘站框并注明顺序待确认。 |
| dataLegend（可选） | 每项用 code、meaning、corner 定义项目图例及相对站框的角位。corner 取 top-left、top-right、bottom-left 或 bottom-right。按本项目图例解释标记。 |
| stations[].dataMarks（可选） | 每项用 code、fields、source，可选 note。code 对应本项目图例，fields 从本站步骤的 records 中选取表.字段，source 引用来源 ID。对于外部 外部追溯系统 接口字段暂缺等情形，用空 fields 并在 note 说明去向、已知依据与待确认问题。 |
| stations[].dataMarkNote（可选） | 写明本站角标的依据、图上未标、客户明确无需采集或仍缺少的字段定义。缺少角标信息时标记待确认；原图空白本身仅说明未见标记。 |
| steps | id、requirements、action、check、records，可选 recordNote 和 fieldMap。records 使用完整的物理表名和字段名。无需记录时用空数组并在 recordNote 中解释原因。一步对应多个要求且写多列时，fieldMap 以每个要求 ID 为键、实际归属字段数组为值；多个要求共用的列可以重复引用。 |
| tables | name、description、columns、primaryKey、indexes、foreignKeys。description 说明记录粒度。每个列对象写 name、type、nullable、description、unit，可选 default。description 包含业务含义、来源、编码或变换、缺值原因与写入时机。无单位可填“—”，待查证的单位明确写“待确认”。 |
| 键 | primaryKey 是有序字段列表。indexes 每项有 name、columns、unique。foreignKeys 每项有 columns、table、references。无独立索引或外键时填空数组。 |
| issues | id、impact、action。指明缺件或冲突涉及的来源、要求、工站与阻断条件，在 action 中给出需要谁确认什么。无未决项时填空数组。 |

文件名采用稳定工站 ID。项目标识用 ASCII 字母、数字、下划线和连字符；新建库生成器采用小写数据库标识。数值类型支持整型、DECIMAL(p,s)、FLOAT、DOUBLE，可带 UNSIGNED。其他可用类型为 CHAR(n)、VARCHAR(n)、DATE、DATETIME、TIMESTAMP、BOOLEAN 和 TEXT。default 仅用于简单常量，省略表示未指定显式默认值。复杂表达式、自增、特殊排序规则、现存混合大小写对象和迁移等按目标数据库另行编制。未覆盖的业务要求保留在评审稿和问题清单中。

## 在本机运行

用户指定的资料文件或项目目录优先，省略路径时从本次工作目录取资料。CLI 以传入的方案 JSON 的父目录识别项目，交付目录由输出参数指定。使用输入与输出的绝对路径即可从任意工作目录调用同一份生成器。

常规生成默认交付到本地。已配置项目专属自动发布的目录会同步飞书，`--local-only` 可让该项目本次只生成本地文件。其他项目也可使用当前 Windows 用户的飞书连接，显式指定 `--feishu-check` 做只读预检，或用 `--feishu` 发布、续传。临时指定其他已授权的云盘文件夹时，在预检与发布命令上都附加 `--feishu-folder <文件夹URL>`。[飞书配置与发布验收](feishu.md)

交付目录内的 `.te-build.json` 记录本次输入及交付文件校验值。飞书发布完成前，发布器通过 API 核对版本目录中的交付清单和原生首页中各链接的实际目标，再将 `feishu-release.json` 的状态记为 `complete`，并保留首页与目录链接。老版生成器的输出可用同一输入重新生成到新目录。

运行前定位当前技能目录。结构检查仅需 Node.js。完整导出需 Node 能解析 docx、@oai/artifact-tool、@viz-js/viz 和 @napi-rs/canvas，后两项用于排布与渲染流程图。Codex 可用 load_workspace_dependencies 获取本机随附的 Node 可执行文件和 node_modules 路径；在该命令进程设置 NODE_PATH 为返回的 node_modules。不要将版本化的本机绝对路径写入项目资料。

```powershell
# 在 Codex 中使用依赖加载器返回的 Node 和 node_modules 路径
$env:NODE_PATH = $runtimeNodeModules
$builder = Join-Path $skillDir 'scripts/build.cjs'
$planFile = Join-Path $projectDir 'plan.json'
$outputDir = Join-Path $projectDir '交付-RevA'
& $runtimeNode $builder $planFile --check
& $runtimeNode $builder $planFile $outputDir
```

`$skillDir` 指向本插件的技能目录，`$projectDir` 指向本次项目。每次选择新的输出目录以保留原版。输出包括 PLTS.docx、TSS 下的逐站 Word 文档、schema.sql 和数据库定义.xlsx。脚本根据同一字段表产生 MySQL InnoDB 建表稿及字典，随后按键顺序添加外键。SQL 用于指定的空库；系统连接、导入和生产升级属于独立操作。

结构检查会识别重复 ID、缺少来源、未分站的要求、悬空字段、复合键顺序或外键类型问题。条款内容正确性、仪器能力、目标引擎版本限制、现有数据迁移及现场节拍需要工程验证。生成后可用客户模板补全复杂图表或客户特有章节，修订 JSON 后重新生成时保留这些增补记录。
