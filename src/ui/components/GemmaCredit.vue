<script setup lang="ts">
import { useLocalModelStore } from '../../stores/localModel';

// About's credit for Gemma (Phase 40, decision 12), desktop only: SettingsView renders it only when `__DESKTOP__` is
// true. Its name, link and licence come from llm-pack/pack.json, as the speech models' credit comes from theirs.
const credits = useLocalModelStore().credits();
</script>

<template>
  <div class="gemma">
    <h3>Gemma</h3>
    <p>
      Translating, summarising and the chat on this computer use
      <template v-for="(model, i) in credits" :key="model.name"
        >{{ i === 0 ? '' : ', '
        }}<a :href="model.card" target="_blank" rel="noopener noreferrer">{{ model.name }}</a> (<a
          :href="model.licence.url"
          target="_blank"
          rel="noopener noreferrer"
          >{{ model.licence.name }}</a
        >), {{ model.copyright }}</template
      >. DeScribe downloads it from Hugging Face when you click <strong>Download Gemma</strong>, and
      sends nothing about you or your recordings. DeScribe is not affiliated with or endorsed by
      Google.
    </p>
  </div>
</template>

<style scoped>
.gemma {
  display: grid;
  gap: var(--space-2);
}

h3 {
  margin: 0;
  font-size: var(--font-size-md);
}
</style>
