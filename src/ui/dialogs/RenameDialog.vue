<template>
  <dialog id="library-rename" class="editor-dialog" aria-labelledby="library-rename-heading">
    <form id="library-rename-form">
      <h2 id="library-rename-heading">重命名导图</h2>
      <label for="library-title">新名称</label>
      <input id="library-title" required maxlength="60" autocomplete="off" />
      <div class="editor-actions">
        <button class="button quiet" type="button" id="library-rename-cancel">取消</button>
        <button class="button primary" type="submit">保存名称</button>
      </div>
    </form>
  </dialog>
</template>
