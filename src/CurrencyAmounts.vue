<script setup>
import { currencyNames } from '../shared/economy.js'
import { currencyIcons } from './currencyArt.js'

defineProps({ amounts: { type: Object, required: true }, gains: Boolean })
const formatter = new Intl.NumberFormat()
</script>

<template>
  <ul class="currency-amounts" :class="{ 'currency-balances': !gains }"
    :aria-label="gains ? 'Currency earned' : 'Wallet balances'">
    <template v-for="(name, id) in currencyNames" :key="id">
      <li v-if="!gains || id === 'ripc' || amounts[id]" :title="name">
        <img :src="currencyIcons[id]" :alt="name" draggable="false" />
        <span>{{ gains ? '+' : '' }}{{ formatter.format(amounts[id]) }}</span>
      </li>
    </template>
  </ul>
</template>

<style scoped>
.currency-amounts {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.currency-amounts li {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  color: #fff7ed;
  font-size: clamp(0.75rem, 2.6vmin, 0.95rem);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.currency-balances li { border-radius: 8px; background: #0a0808; }
.currency-amounts img { width: 24px; height: 24px; object-fit: contain; }
</style>
