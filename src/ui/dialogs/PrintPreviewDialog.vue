<template>
  <dialog id="print-preview" aria-labelledby="print-heading">
    <form method="dialog">
      <button class="button icon-only dialog-close" aria-label="关闭打印预览"><svg class="icon"><use href="#i-close" /></svg></button>
      <h2 id="print-heading">打印预览</h2>
      <div id="print-image"></div>
      <button class="button primary" type="button" id="print-map">打印 / 另存 PDF</button>
    </form>
  </dialog>
</template>
