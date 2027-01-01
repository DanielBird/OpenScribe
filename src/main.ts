import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { useLocalModelStore } from './stores/localModel';
import { openKeys } from './stores/settings';
import { applySavedTheme } from './stores/settings/theme';
import { useSpeechPackStore } from './stores/speechPack';
import { useTranscriptStore } from './stores/transcript';
import '@fontsource-variable/dm-sans/wght.css';
import './ui/styles/tokens.css';
import './ui/styles/base.css';

function start(): void {
  const pinia = createPinia();
  createApp(App).use(pinia).mount('#app');

  // The last transcript comes back after a reload; Setup offers it (DECISIONS.md D10).
  void useTranscriptStore(pinia).loadAutosave();

  // The speech models' status, asked for while Home is open, so Setup knows the engine when it opens (audit BUG-6).
  if (__DESKTOP__) void useSpeechPackStore(pinia).refresh();
  // Gemma's, so the model lists know whether it can be chosen (Phase 40, decision 11). Read from its receipt: no hashing.
  if (__DESKTOP__) void useLocalModelStore(pinia).refresh();
}

// Before the keys, which can take 3 seconds in the desktop app.
applySavedTheme();

// The desktop app reads the saved keys first: the settings store takes them when it is created, and one created too early
// would take them for empty (DECISIONS.md D67). At most 3 seconds. The HTML file starts at once.
if (__DESKTOP__) void openKeys().finally(start);
else start();
