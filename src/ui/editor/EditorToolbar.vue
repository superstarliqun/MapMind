<script setup lang="ts">
import RelationSettings from "./RelationSettings.vue";
import MapSettings from "./MapSettings.vue";
</script>

<template>
  <div class="editor-controls" id="editor-controls">
    <div class="editor-document" role="group" aria-label="当前导图">
      <button class="button icon-only" id="open-library" type="button" title="返回我的导图" aria-label="打开我的导图"><svg class="icon" aria-hidden="true"><use href="#i-back" /></svg></button>
      <input id="document-title" aria-label="导图名称" title="点击修改导图名称" maxlength="60" autocomplete="off" />
      <button class="button tool icon-only" id="undo" type="button" title="撤销" aria-label="撤销"><svg class="icon"><use href="#i-undo" /></svg></button>
      <button class="button tool icon-only" id="redo" type="button" title="重做" aria-label="重做"><svg class="icon"><use href="#i-redo" /></svg></button>
    </div>
    <div class="canvas-toolbar" id="node-tools" role="group" aria-label="节点工具">
      <button class="button tool icon-only" id="add-child" type="button" aria-label="添加子主题" aria-keyshortcuts="Tab" data-hint-title="子主题" data-hint-key="Tab" data-hint-description="为选中的主题添加子主题"><svg class="icon" aria-hidden="true"><use href="#i-child" /></svg></button>
      <button class="button tool icon-only" id="add-sibling" type="button" aria-label="添加同级主题" aria-keyshortcuts="Enter" data-hint-title="同级主题" data-hint-key="Enter" data-hint-description="在选中主题后添加同级主题"><svg class="icon" aria-hidden="true"><use href="#i-sibling" /></svg></button>
      <button class="button tool icon-only" id="add-relation" type="button" aria-label="关系线" aria-pressed="false" data-hint-title="关系线" data-hint-description="在两个主题之间添加关系线"><svg class="icon" aria-hidden="true"><use href="#i-relation" /></svg></button>
      <span class="tool-divider"></span>
      <button class="button tool icon-only" id="open-map-settings" type="button" aria-label="导图设置" aria-expanded="false" aria-controls="map-settings" data-hint-title="导图设置" data-hint-description="调整导图布局、连线和主题"><svg class="icon" aria-hidden="true"><use href="#i-settings" /></svg></button>
    </div>
    <div class="tool-hint" id="tool-hint" role="tooltip" hidden>
      <div class="tool-hint-heading"><strong id="tool-hint-title"></strong><kbd id="tool-hint-key" hidden></kbd></div>
      <span class="tool-hint-description" id="tool-hint-description"></span>
    </div>
    <div class="file-actions" role="group" aria-label="文件操作">
      <button class="button icon-only" id="save-backup" type="button" aria-label="导出备份" title="导出备份" hidden><svg class="icon"><use href="#i-download" /></svg></button>
      <button class="button" id="import-map" type="button" title="导入 JSON" aria-label="导入 JSON"><svg class="icon" aria-hidden="true"><use href="#i-upload" /></svg><span>导入</span></button>
      <button class="button primary" id="export-map" type="button" title="导出导图" aria-label="导出导图"><svg class="icon" aria-hidden="true"><use href="#i-download" /></svg><span>导出</span></button>
    </div>
    <RelationSettings />
    <MapSettings />
  </div>
</template>
