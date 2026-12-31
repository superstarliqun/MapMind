<template>
  <dialog id="map-search" class="map-search" aria-labelledby="map-search-heading">
    <button class="button icon-only dialog-close" id="close-map-search" type="button" aria-label="关闭查找"><svg class="icon"><use href="#i-close" /></svg></button>
    <h2 id="map-search-heading">查找与替换</h2>
    <label for="search-query">查找主题名称和备注</label>
    <input id="search-query" type="search" maxlength="160" autocomplete="off" autofocus />
    <label><input id="search-branch" type="checkbox" /> 仅查找打开查找时选中的分支</label>
    <div class="search-navigation">
      <button class="button quiet" id="search-previous" type="button" disabled>上一个</button>
      <button class="button quiet" id="search-next" type="button" disabled>下一个</button>
      <button class="button quiet" id="search-locate" type="button" disabled>定位当前结果</button>
    </div>
    <label for="search-replacement">替换为</label>
    <div class="search-replacement">
      <input id="search-replacement" type="text" maxlength="2000" autocomplete="off" />
      <button class="button quiet" id="replace-current" type="button" disabled>替换当前项</button>
      <button class="button quiet" id="replace-all" type="button" disabled>全部替换</button>
    </div>
    <details id="replace-preview" hidden><summary id="replace-preview-heading"></summary><ul id="replace-preview-list"></ul></details>
    <p id="search-status" class="search-status" role="status"></p>
    <ul id="search-results" class="search-results" aria-label="查找结果"></ul>
  </dialog>
</template>
