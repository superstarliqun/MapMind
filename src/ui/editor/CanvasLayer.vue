<template>
  <span id="save-status" role="status"><span id="save-text">正在加载…</span></span>
  <div id="board-grid" class="board-grid" aria-hidden="true"></div>
  <div id="canvas-pan-layer" class="canvas-pan-layer">
    <div id="world" class="world">
      <svg id="connections" class="connections" width="1" height="1" aria-hidden="true"></svg>
      <svg id="annotations" class="connections map-annotations" width="1" height="1" role="group" aria-label="关系线"></svg>
      <svg id="relation-preview" class="connections relation-preview" width="1" height="1" aria-hidden="true" hidden>
        <path id="relation-preview-line" vector-effect="non-scaling-stroke" />
        <path id="relation-preview-arrow" vector-effect="non-scaling-stroke" />
      </svg>
      <div id="nodes" class="nodes"></div>
      <div id="branch-toggles" class="branch-toggles" role="group" aria-label="分支折叠和展开"></div>
      <div id="drag-preview" class="drag-preview" aria-hidden="true" hidden></div>
      <svg id="drop-cue" class="connections drop-cue" width="1" height="1" aria-hidden="true" hidden>
        <path vector-effect="non-scaling-stroke" />
        <rect rx="3" vector-effect="non-scaling-stroke" />
      </svg>
    </div>
  </div>
  <div id="marquee" class="marquee" aria-hidden="true" hidden></div>
</template>
