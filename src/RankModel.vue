<script setup>
defineProps({
  art: { type: Object, required: true },
})
</script>

<template>
  <picture class="rank-model" aria-hidden="true">
    <source media="(prefers-reduced-motion: reduce)" :srcset="art.still">
    <img :src="art.animated" alt="" draggable="false">
  </picture>
</template>

<style scoped>
.rank-model { display: block; pointer-events: none; }
.rank-model img { display: block; width: 100%; height: 100%; object-fit: contain; }
</style>
