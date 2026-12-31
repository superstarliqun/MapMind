<template>
  <div id="context-actions" class="context-actions" role="group" aria-label="右键操作" hidden>
    <button class="button" id="context-free">自由节点</button>
    <button class="button" id="context-tidy" aria-keyshortcuts="Control+Shift+U Meta+Shift+U">一键整理<kbd class="shortcut" aria-hidden="true">⌘/Ctrl+Shift+U</kbd></button>
    <button class="button" id="context-copy" aria-keyshortcuts="Control+C Meta+C">复制分支<kbd class="shortcut" aria-hidden="true">⌘/Ctrl+C</kbd></button>
    <button class="button" id="context-cut" aria-keyshortcuts="Control+X Meta+X">剪切分支<kbd class="shortcut" aria-hidden="true">⌘/Ctrl+X</kbd></button>
    <button class="button" id="context-paste" aria-keyshortcuts="Control+V Meta+V">粘贴分支<kbd class="shortcut" aria-hidden="true">⌘/Ctrl+V</kbd></button>
    <button class="button" id="context-child" aria-keyshortcuts="Tab">添加子主题<kbd class="shortcut" aria-hidden="true">Tab</kbd></button>
    <button class="button" id="context-auto-width" hidden>恢复自动宽度</button>
    <button class="button" id="context-collapse" hidden>折叠分支</button>
    <button class="button danger" id="context-delete" aria-keyshortcuts="Backspace Delete">删除选中主题<kbd class="shortcut" aria-hidden="true">Delete</kbd></button>
    <button class="button" id="context-relation">添加关系线</button>
  </div>
</template>
