<script setup lang="ts">
const route = useRoute()
const repo = computed(() => String(route.params.repo))
const slug = computed(() => {
  const param = route.params.slug
  return Array.isArray(param) ? param.join('/') : String(param ?? '')
})
</script>

<template>
  <DocsProject :repo="repo" :slug="slug" />
</template>
