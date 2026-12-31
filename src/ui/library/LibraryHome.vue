<script setup lang="ts">
import brandIcon from "../../../assets/icons/zhixu-icon.ico";
</script>

<template>
  <main id="library-home" class="library-home" aria-label="我的导图" tabindex="-1" aria-busy="true" hidden>
    <aside class="library-sidebar" aria-label="导图库导航">
      <div class="library-brand"><img class="library-brand-icon" :src="brandIcon" alt="" aria-hidden="true" />MapMind</div>
      <nav class="library-navigation" aria-label="导图库分类">
        <span class="library-nav-label" aria-hidden="true">导图库</span>
        <button class="button" type="button" id="library-maps" aria-pressed="true"><svg class="icon" aria-hidden="true"><use href="#i-clock" /></svg>最近编辑</button>
        <button class="button" type="button" id="library-trash" aria-pressed="false"><svg class="icon" aria-hidden="true"><use href="#i-trash" /></svg>回收站</button>
      </nav>
      <div class="library-navigation library-create" role="group" aria-label="导图工具">
        <span class="library-nav-label" aria-hidden="true">导图工具</span>
        <button class="button" type="button" id="library-import" disabled><svg class="icon" aria-hidden="true"><use href="#i-upload" /></svg>导入 JSON</button>
      </div>
    </aside>
    <div class="library-content">
      <header class="library-heading-row">
        <div class="library-heading-meta">
          <span class="library-heading-title">我的导图</span>
          <span class="library-heading-sub">本地离线保存 · 自动同步</span>
        </div>
        <div class="library-create">
          <label class="library-search"><svg class="icon" aria-hidden="true"><use href="#i-search" /></svg><input id="library-query" type="search" aria-label="搜索导图名称" placeholder="搜索导图名称" maxlength="60" autocomplete="off" /></label>
          <button class="button primary" type="button" id="library-blank" disabled><svg class="icon" aria-hidden="true"><use href="#i-plus" /></svg>新建导图</button>
        </div>
      </header>
      <section class="library-browser" aria-labelledby="library-location">
        <div class="library-tools">
          <div class="library-location"><h2 id="library-location">最近编辑</h2><p class="library-count" id="library-count" role="status">正在加载导图…</p></div>
          <div class="library-filters">
            <button class="button library-more" type="button" id="library-trash-more" aria-label="回收站操作" hidden>⋯</button>
            <label class="library-sort"><svg class="icon" aria-hidden="true"><use href="#i-sort" /></svg>
              <select id="library-sort" aria-label="排序">
                <option value="modified">最新优先</option>
                <option value="name">按名称</option>
              </select>
            </label>
          </div>
        </div>
        <div id="library-columns" class="library-columns" aria-hidden="true" hidden><span>名称</span><span>修改时间</span></div>
        <ul class="library-list" id="library-list"></ul>
        <div class="library-empty" id="library-empty" hidden><p id="library-empty-message"></p></div>
        <p class="library-hint" id="library-warning" role="status" hidden></p>
      </section>
    </div>
    <p id="library-context-hint" hidden>右键或按 Shift + F10 打开导图操作。</p>
    <div id="library-context" class="library-context" role="group" aria-label="导图操作" hidden></div>
  </main>
</template>
