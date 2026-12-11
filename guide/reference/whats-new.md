---
outline: false
---

<script setup>
import { ref } from 'vue';
import { data } from './changelog.data.js';

const grouping = ref('build');
</script>

# What's new

Every build of Ariadne since the v2 start, newest first, with what it changed. The app shows the same list in **Settings › Ariadne › What's new**, and after an update it marks the builds that are new since the one you had. Each new build adds its own entry, and this page follows within a few minutes.

Each build's changes are grouped under **New** (something to try), **Improved** (something that works better) and **Fixed** (something that was wrong). **By build** lists every build on its own; **By day** puts together everything that changed on one day. Changes that only affect how Ariadne is built (tests, checks, refactors, docs) are counted on one line. The number after each change is the pull request that made it.

<div class="whats-new-switch" role="group" aria-label="Group changes">
  <button type="button" :aria-pressed="grouping === 'build'" @click="grouping = 'build'">By build</button>
  <button type="button" :aria-pressed="grouping === 'day'" @click="grouping = 'day'">By day</button>
</div>

<template v-if="grouping === 'build'">
  <div v-for="entry in data.builds" :key="entry.build">
    <h2 :id="`build-${entry.build}`" tabindex="-1">Build {{ entry.build }} <small>· {{ entry.day }}</small></h2>
    <template v-for="group in entry.groups" :key="group.kind">
      <h3 :class="['whats-new-kind', `kind-${group.kind}`]">{{ group.label }}</h3>
      <ul>
        <li v-for="change in group.changes" :key="`${change.pr}-${change.text}`">
          {{ change.text }}
          <a :href="`https://github.com/thomasmuys/ariadne/pull/${change.pr}`">#{{ change.pr }}</a>
        </li>
      </ul>
    </template>
    <p v-if="entry.upkeep" class="whats-new-upkeep">{{ entry.upkeep }}</p>
  </div>
</template>

<template v-else>
  <div v-for="day in data.days" :key="day.date">
    <h2 :id="`day-${day.date}`" tabindex="-1">{{ day.day }} <small>· {{ day.span }}</small></h2>
    <template v-for="group in day.groups" :key="group.kind">
      <h3 :class="['whats-new-kind', `kind-${group.kind}`]">{{ group.label }}</h3>
      <ul>
        <li v-for="change in group.changes" :key="`${change.pr}-${change.text}`">
          {{ change.text }}
          <a :href="`https://github.com/thomasmuys/ariadne/pull/${change.pr}`">#{{ change.pr }}</a>
        </li>
      </ul>
    </template>
    <p v-if="day.upkeep" class="whats-new-upkeep">{{ day.upkeep }}</p>
  </div>
</template>

<style scoped>
.whats-new-switch {
  display: inline-flex;
  margin-top: 16px;
}

.whats-new-switch button {
  padding: 4px 12px;
  border: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 14px;
}

.whats-new-switch button:first-child {
  border-radius: 6px 0 0 6px;
}

.whats-new-switch button + button {
  margin-left: -1px;
  border-radius: 0 6px 6px 0;
}

.whats-new-switch button[aria-pressed='true'] {
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}

.whats-new-kind {
  display: inline-block;
  margin: 16px 0 4px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  color: var(--kind);
  background: var(--kind-bg);
  font-size: 12px;
  letter-spacing: 0.04em;
  line-height: 20px;
  text-transform: uppercase;
}

/* The app's --kind-new, --kind-improved and --kind-fixed (and their -bg),
   as theme-palette.ts makes them, light then dark: keep the two in step. */
.kind-new {
  --kind: #4a4cac;
  --kind-bg: #eaedff;
}

.kind-improved {
  --kind: #065da0;
  --kind-bg: #e2f0ff;
}

.kind-fixed {
  --kind: #146d34;
  --kind-bg: #dcf7e1;
}

:global(.dark) .kind-new {
  --kind: #b7c0ff;
  --kind-bg: #232640;
}

:global(.dark) .kind-improved {
  --kind: #98caff;
  --kind-bg: #182a3d;
}

:global(.dark) .kind-fixed {
  --kind: #8adb9c;
  --kind-bg: #162f1c;
}

.whats-new-upkeep {
  color: var(--vp-c-text-2);
}
</style>
