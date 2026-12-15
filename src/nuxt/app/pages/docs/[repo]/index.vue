<script setup lang="ts">
const route = useRoute()
const repo = computed(() => String(route.params.repo))
</script>

<template>
  <DocsProject :repo="repo" />
</template>
