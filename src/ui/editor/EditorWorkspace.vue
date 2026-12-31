<script setup lang="ts">
import EditorToolbar from "./EditorToolbar.vue";
import CanvasLayer from "./CanvasLayer.vue";
import ContextActions from "./ContextActions.vue";
import BoardFooter from "./BoardFooter.vue";
</script>

<template>
  <div class="workspace" id="workspace" hidden>
    <main id="board" class="board" tabindex="-1" aria-label="思维导图画布" aria-keyshortcuts="Control+A Meta+A">
      <EditorToolbar />
      <CanvasLayer />
      <ContextActions />
      <BoardFooter />
    </main>
  </div>
</template>
