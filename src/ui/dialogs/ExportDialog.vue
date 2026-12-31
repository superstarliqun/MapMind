<template>
  <dialog id="export-dialog" aria-labelledby="export-heading">
    <form method="dialog">
      <button class="button icon-only dialog-close" aria-label="关闭"><svg class="icon"><use href="#i-close" /></svg></button>
      <h2 id="export-heading">导出导图</h2>
      <div class="export-options">
        <button class="button quiet" id="export-json">JSON 源文件</button>
        <button class="button primary" id="export-png">PNG 图片</button>
        <button class="button quiet" id="export-svg">SVG 矢量图</button>
        <button class="button quiet" id="export-markdown">Markdown 大纲</button>
        <button class="button quiet" id="export-pdf">PDF 打印</button>
      </div>
    </form>
  </dialog>
</template>
