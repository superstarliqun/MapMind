<template>
  <div class="board-footer">
    <div class="zoom-controls" id="canvas-zoom" role="group" aria-label="画布视图">
      <button class="button icon-only" id="center-root" type="button" aria-label="回到中心主题" title="回到中心主题"><svg class="icon"><use href="#i-map" /></svg></button>
      <button class="button icon-only" id="zoom-out" title="缩小（⌘/Ctrl + −）" aria-label="缩小" aria-keyshortcuts="Meta+- Control+-"><svg class="icon"><use href="#i-minus" /></svg></button>
      <button class="button zoom-number" id="zoom-reset" title="重置为 100%（⌘/Ctrl + 0）" aria-label="重置为 100%" aria-keyshortcuts="Meta+0 Control+0">100%</button>
      <button class="button icon-only" id="zoom-in" title="放大（⌘/Ctrl + ＋）" aria-label="放大" aria-keyshortcuts="Meta+= Control+= Meta+Shift+= Control+Shift+="><svg class="icon"><use href="#i-plus" /></svg></button>
    </div>
  </div>
</template>
