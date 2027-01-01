# SciPDF For Zotero

[![zotero target version](https://img.shields.io/badge/Zotero-7+-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)

[English](../README.md) | 简体中文

# 介绍
这是一个用于 Zotero 7 及以上版本的 Sci-Hub 插件。  
此插件利用了 Zotero 内自带的 [PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers)方案，将 Sci-Hub 的 resolver 自动填入 `extensions.zotero.findPDFs.resolvers` 字段，以实现在zotero内从sci-hub下载pdf。

> [Zotero代码](https://github.com/zotero/zotero/blob/5536f8d2bd08ddac9074b9df05b7d205273835e7/chrome/content/zotero/xpcom/attachments.js#L1350)  
> [自定义PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers)  
> [Zotero中文社区相关信息](https://zotero-chinese.com/user-guide/plugins/Zotero-scihub.html#操作步骤)  

# 使用
下载并安装[最新版插件](https://github.com/syt2/zotero-scipdf/releases/latest/download/sci-pdf.xpi)。

- 选中一篇或多篇文献，右键点击`获取PDF`。插件会跳过已有 PDF 或 EPUB 的条目，以及无法写入附件的文献库。
- 对于新增的带有`DOI`的条目，如果在首选项内勾选了`自动下载PDF`选项，则Zotero会自动尝试下载附件

### 增加/删除Sci-Hub站点
首次安装时插件会内置部分常用的Sci-Hub站点，若需要添加其他Sci-Hub站点，或删除已有Sci-Hub站点的，可以在插件的设置界面内编辑，不同的站点以`,`或`，`分割

# 常见问题

- **插件用哪个 DOI？** 依次检查 DOI 字段、其他字段中以 `DOI:` 开头的行和条目网址。标题和附件中引用的 DOI 不参与下载。
- **为什么批量下载停止了？** 所有镜像都要求验证时，插件会停止本批下载并显示一个镜像网址。可在浏览器中检查该站点，或在设置里更换站点后重试。
- **PDF 如何命名？** 开启 PDF 自动重命名后，插件使用 Zotero 的文件名模板。关闭时保留来源文件名，只保留一个 `.pdf` 后缀。
- **禁用插件后会怎样？** 插件会从 Zotero 中移除自己注册的站点，重新启用时恢复已保存的列表。清空站点列表后，手动下载也会停止。
