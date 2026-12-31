<script setup lang="ts">
import AppIcons from "./ui/layout/AppIcons.vue";
import LibraryHome from "./ui/library/LibraryHome.vue";
import EditorWorkspace from "./ui/editor/EditorWorkspace.vue";
import WindowTitlebar from "./ui/layout/WindowTitlebar.vue";
import RenameDialog from "./ui/dialogs/RenameDialog.vue";
import TrashDeleteDialog from "./ui/dialogs/TrashDeleteDialog.vue";
import MapSearchDialog from "./ui/dialogs/MapSearchDialog.vue";
import ExportDialog from "./ui/dialogs/ExportDialog.vue";
import PrintPreviewDialog from "./ui/dialogs/PrintPreviewDialog.vue";
import ToastLayer from "./ui/layout/ToastLayer.vue";
</script>

<template>
  <AppIcons />
  <LibraryHome />
  <input id="file-input" type="file" accept=".json,application/json" hidden />
  <EditorWorkspace />
  <WindowTitlebar />
  <RenameDialog />
  <TrashDeleteDialog />
  <MapSearchDialog />
  <ExportDialog />
  <PrintPreviewDialog />
  <ToastLayer />
</template>
