<template>
  <section id="relation-settings" class="map-settings relation-settings editor-dialog" aria-labelledby="annotation-heading" hidden>
    <div class="map-settings-heading">
      <h2 id="annotation-heading">编辑关系线</h2>
      <button class="button icon-only" id="close-relation-settings" type="button" aria-label="关闭关系线设置"><svg class="icon" aria-hidden="true"><use href="#i-close" /></svg></button>
    </div>
    <p class="annotation-scope" id="annotation-scope"></p>
    <label for="annotation-label">标签</label>
    <input id="annotation-label" type="text" maxlength="120" autocomplete="off" />
    <div class="relation-fields">
      <div>
        <label for="annotation-color">颜色</label>
        <select id="annotation-color"></select>
      </div>
      <div>
        <label for="annotation-style">线型</label>
        <select id="annotation-style"></select>
      </div>
    </div>
    <div class="editor-actions">
      <button class="button danger" type="button" id="remove-annotation">删除关系线</button>
    </div>
  </section>
</template>
