---
outline: false
---

<script setup>
import { data as builds } from './changelog.data.js';
</script>

# What's new

Every build of Ariadne since the v2 start, newest first, with what it changed. The app shows the same list in **Settings › Ariadne › What's new**, and after an update it marks the builds that are new since the one you had. Each new build adds its own entry, and this page follows within a few minutes.

Changes that only affect how Ariadne is built (tests, checks, refactors, docs) are counted on one line per build. The number after each change is the pull request that made it.

<div v-for="entry in builds" :key="entry.build">
  <h2 :id="`build-${entry.build}`" tabindex="-1">Build {{ entry.build }} <small>· {{ entry.day }}</small></h2>
  <ul>
    <li v-for="change in entry.changes" :key="`${change.pr}-${change.text}`">
      {{ change.text }}
      <a :href="`https://github.com/thomasmuys/ariadne/pull/${change.pr}`">#{{ change.pr }}</a>
    </li>
    <li v-if="entry.upkeep">{{ entry.upkeep }}</li>
  </ul>
</div>
