<template>
  <dialog id="trash-delete" aria-labelledby="trash-delete-heading" aria-describedby="trash-delete-message">
    <form id="trash-delete-form">
      <h2 id="trash-delete-heading">永久删除</h2>
      <p id="trash-delete-message"></p>
      <div class="editor-actions">
        <button class="button quiet" type="button" id="trash-delete-cancel" autofocus>取消</button>
        <button class="button danger-confirm" type="submit" id="trash-delete-confirm">永久删除</button>
      </div>
    </form>
  </dialog>
</template>
