<script setup lang="ts">
const id = "1";
async function load() {
  const r = await fetch(`/api/users/${id}`);
  return r.json();
}
load();
</script>

<template>
  <h1>User</h1>
</template>
