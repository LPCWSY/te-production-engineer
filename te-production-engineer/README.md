# 产测开发工程师

从测试开发资料生成 PLTS、各站 TSS、MySQL 建表稿和 Excel 数据库定义表。插件在 Codex 桌面本机读取本次任务的项目目录，以用户指定的资料和版次为依据。

## 第一次运行

在 Codex 里打开一个本地项目，选中 Production Test Engineer，发送这条消息。

> 使用插件自带的虚构提示灯示例生成整套产测文件，只保存到本地。告诉我去哪一页查电流判据、执行步骤和数据库字段。

样例位于 [bench.json](skills/production-test-plan/examples/bench.json)。预期得到一份 PLTS、两份 TSS、一份 SQL 和一份 Excel。流程图应包含双站主线、异常隔离和 S/D 角标。正式项目用自己的产品资料和批准条件。

结构检查需要 Node.js。常规 Word 和 Excel 生成使用 Codex 桌面提供的工作区运行时和依赖。安装在该环境后，助手可按[生成器说明](skills/production-test-plan/references/build.md)直接运行。

## 飞书选项

- **发布整套文件**。为本机配置自己的飞书企业应用和目标目录。插件上传本次生成的产物，在飞书首页创建可编辑流程画板，验证文件和链接后返回回执。[飞书发布](skills/production-test-plan/references/feishu.md)
- **读评审稿和画板**。安装官方 Lark CLI 和相关 Skills，用自己的飞书身份授权后给出文档链接。插件可读取目录、章节、原生画板节点和评审意见。[飞书 CLI 评审](skills/production-test-plan/references/feishu-cli.md)

飞书为可选功能。一般生成默认保存本地。飞书发布仅使用你配置的连接和授权目录，各自的凭据独立保存在本机或配置的运行环境。
