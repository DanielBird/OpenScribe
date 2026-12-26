<script setup lang="ts" generic="Choice">
import { useId } from 'vue';

// **Run on** in Settings' bands for the models on this computer: where they run, of the places offered.
defineProps<{
  options: readonly { id: string; label: string; choice: Choice }[];
  /** The id of the option in use. */
  checked: string | undefined;
}>();

/** On `click` as well as `change`: a click on the radio already checked fires no `change` (audit GPU-4). */
defineEmits<{ choose: [choice: Choice] }>();

const name = useId();
</script>

<template>
  <fieldset class="run-on">
    <legend class="legend">Run on</legend>
    <div class="choices">
      <label v-for="option in options" :key="option.id" class="choice">
        <input
          type="radio"
          :name="name"
          :value="option.id"
          :checked="option.id === checked"
          @change="$emit('choose', option.choice)"
          @click="$emit('choose', option.choice)"
        />
        {{ option.label }}
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.run-on {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.legend {
  padding: 0;
  font-weight: 600;
}

.choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
}

.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
}

.choice input {
  margin: 0;
  accent-color: var(--color-accent);
}
</style>
