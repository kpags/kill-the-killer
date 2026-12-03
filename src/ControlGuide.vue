<script setup>
const groups = [
  { title: 'Move and interact', bindings: [
    ['W / A / S / D', 'Move up, left, down, or right'],
    ['Left Shift', 'Sprint while moving'],
    ['E', 'Use a nearby spot or hide'],
    ['F', 'Open or close the Actions wheel'],
    ['Move mouse', 'Aim at a character'],
  ] },
  { title: 'Items and combat', bindings: [
    ['1 / 2 / 3 / 4', 'Equip the matching inventory slot'],
    ['Left click', 'Use the equipped item'],
    ['Right click', 'Punch a nearby player to stun them'],
    ['Hold G', 'Arm or disarm the equipped item’s skill'],
  ] },
  { title: 'Menus and spectating', bindings: [
    ['P', 'Pause'],
    ['Hold Tab', 'Show the scoreboard'],
    ['← / →', 'Watch the previous or next area'],
    ['Esc', 'Close a dialog or go back'],
  ] },
  { title: 'On touchscreens', bindings: [
    ['Joystick', 'Move'],
    ['Sprint / Interact', 'Run or use a nearby spot'],
    ['Actions', 'Choose a character action'],
    ['Attack / Stun', 'Use your item or punch a nearby character'],
    ['Hold Attack', 'Arm or disarm the equipped item’s skill'],
    ['Tap item slot', 'Equip that item'],
    ['Pause / Scoreboard', 'Open the menu or view the scoreboard'],
  ] },
]
</script>

<template>
  <div class="control-guide">
    <section v-for="group in groups" :key="group.title">
      <h3>{{ group.title }}</h3>
      <dl>
        <div v-for="[input, action] in group.bindings" :key="input">
          <dt><kbd>{{ input }}</kbd></dt>
          <dd>{{ action }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.control-guide { display: grid; gap: 14px; }
h3 { margin: 0 0 6px; font-size: 0.92rem; }
dl { display: grid; gap: 6px; margin: 0; font-size: 0.82rem; }
dl > div { display: grid; grid-template-columns: minmax(5rem, 0.85fr) 1.3fr; align-items: start; gap: 8px; }
kbd {
  display: inline-block;
  padding: 1px 5px;
  border: 1px solid #ffdfba65;
  border-radius: 5px;
  background: #251e25ee;
  font: inherit;
  font-weight: 700;
}
dd { margin: 0; }
</style>
