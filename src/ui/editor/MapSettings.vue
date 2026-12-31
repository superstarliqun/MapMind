<template>
  <section id="map-settings" class="map-settings" aria-labelledby="map-settings-heading" hidden>
    <div class="map-settings-heading">
      <h2 id="map-settings-heading">导图设置</h2>
      <button class="button icon-only" id="close-map-settings" aria-label="关闭导图设置"><svg class="icon"><use href="#i-close" /></svg></button>
    </div>
    <div id="settings-categories" class="settings-categories" role="group" aria-label="设置分类">
      <button class="button" type="button" data-category="layout" aria-controls="layout-settings" aria-pressed="true">布局</button>
      <button class="button" type="button" data-category="lines" aria-controls="line-settings" aria-pressed="false">连线样式</button>
      <button class="button" type="button" data-category="themes" aria-controls="appearance-settings" aria-pressed="false">主题</button>
    </div>
    <div id="layout-settings" class="layout-settings">
      <label for="settings-layout">展开方向</label>
      <select id="settings-layout"><option value="right">向右展开</option><option value="balanced">双侧布局</option></select>
    </div>
    <div id="line-settings" hidden>
      <p class="line-style-scope" id="line-style-scope">应用到整张导图</p>
      <div id="line-style-options" class="line-style-options" role="group" aria-labelledby="line-style-scope"></div>
    </div>
    <div id="appearance-settings" hidden>
      <div id="theme-options" class="theme-options" role="group" aria-label="导图主题"></div>
      <fieldset class="appearance-controls">
        <legend>画布外观</legend>
        <div class="appearance-row">
          <label for="appearance-background">背景色</label>
          <input id="appearance-background" type="color" />
          <button class="button quiet" id="reset-background" type="button">用主题色</button>
        </div>
        <label class="appearance-row" for="appearance-grid"><span>显示网格</span><input id="appearance-grid" type="checkbox" /></label>
        <label class="appearance-slider" for="appearance-horizontal">水平间距 <output id="appearance-horizontal-value"></output></label>
        <input id="appearance-horizontal" type="range" />
        <label class="appearance-slider" for="appearance-vertical">垂直间距 <output id="appearance-vertical-value"></output></label>
        <input id="appearance-vertical" type="range" />
        <button class="button quiet" id="reset-appearance" type="button">恢复默认外观</button>
      </fieldset>
    </div>
  </section>
</template>
