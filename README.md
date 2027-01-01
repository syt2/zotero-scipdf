# SciPDF For Zotero

[![zotero target version](https://img.shields.io/badge/Zotero-7+-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)

English | [简体中文](doc/README-zhCN.md)


# Introduction
This is a Sci-Hub plugin designed for Zotero 7 and above.  
This plugin utilizes Zotero's built-in [PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers) feature.  
It automatically writes Sci-Hub's resolver into the `extensions.zotero.findPDFs.resolvers` field and enabling automatic PDF downloads from Sci-Hub within Zotero.

> [Detail code in Zotero](https://github.com/zotero/zotero/blob/5536f8d2bd08ddac9074b9df05b7d205273835e7/chrome/content/zotero/xpcom/attachments.js#L1350)  
> [Custom PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers)  
> [Zotero Chinese user guide](https://zotero-chinese.com/user-guide/plugins/Zotero-scihub.html#操作步骤)  

# Usage
Download and install the [latest release xpi file](https://github.com/syt2/zotero-scipdf/releases/latest/download/sci-pdf.xpi).

- Select one or more items and choose `Fetch PDF` from the context menu. Items with a PDF or EPUB and libraries that do not allow attachments are skipped.
- For newly added items with a `DOI`, if the `Automatically download PDFs` option is enabled in the preferences, Zotero will attempt to download the attachments automatically.

### Add/Remove Sci-Hub Sites
Upon first installation, the plugin will come pre-configured with some common Sci-Hub sites. If you need to add other Sci-Hub sites or remove existing ones, you can edit them in the plugin's settings. Different sites can be separated by commas `,`.

# FAQs

- **Which DOI is used?** The plugin checks the DOI field, a line beginning with `DOI:` in Extra, then the item URL. It ignores references in titles and attachments.
- **Why did a batch stop?** When every mirror requests verification, the plugin stops and shows one mirror URL. Check that site in a browser or change the sites in preferences, then try again.
- **How are PDFs named?** The plugin uses Zotero's filename template when automatic renaming is enabled for PDFs. Otherwise it keeps the source filename with a single `.pdf` extension.
- **What happens when I disable the plugin?** Sci-PDF removes its registered sites from Zotero and restores your saved list when re-enabled. Clearing the list also stops manual lookups.
