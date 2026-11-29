<script setup lang="ts">
import { computed } from 'vue';
import { ProviderError } from '../../providers/errors';
import { useNavStore } from '../../stores/nav';

// **Open Settings** beside a failure that is fixed there (`fixIn: 'settings'`): Gemma not downloaded (Phase 40,
// decision 13), wherever its failure shows. Nothing for any other failure.
const props = defineProps<{ error: unknown }>();
const nav = useNavStore();

const show = computed(
  () => props.error instanceof ProviderError && props.error.opts.fixIn === 'settings',
);
</script>

<template>
  <button v-if="show" type="button" class="button" @click="nav.openSettings()">
    Open Settings
  </button>
</template>
