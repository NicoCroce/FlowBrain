<script setup lang="ts">
async function create() {
  await fetch("/api/users", { method: "POST", body: JSON.stringify({}) });
}
</script>

<template>
  <button @click="create">New</button>
</template>
