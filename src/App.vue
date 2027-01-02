<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch, type Component } from 'vue';
import { useNavStore, type Mode, type Step } from './stores/nav';
import { useProjectStore } from './stores/project';
import AppHeader from './ui/components/AppHeader.vue';
import SettingsButton from './ui/components/SettingsButton.vue';
import UnsavedGlossaryNotice from './ui/components/UnsavedGlossaryNotice.vue';
import UnsavedSummaryNotice from './ui/components/UnsavedSummaryNotice.vue';
import { provideFooterSteps } from './ui/composables/useFooterSteps';
import { useBrowserHistory } from './ui/composables/useBrowserHistory';
import { useLightCopy } from './ui/composables/useLightCopy';
import GlossaryView from './ui/views/GlossaryView.vue';
import HomeView from './ui/views/HomeView.vue';
import OutputView from './ui/views/OutputView.vue';
import ProjectView from './ui/views/ProjectView.vue';
import SettingsView from './ui/views/SettingsView.vue';
import SetupView from './ui/views/SetupView.vue';

type View = Step | Exclude<Mode, 'transcribe'>;

const nav = useNavStore();
const views: Record<View, Component> = {
  home: HomeView,
  setup: SetupView,
  glossary: GlossaryView,
  output: OutputView,
  project: ProjectView,
  settings: SettingsView,
};
// Home, Project and Settings are one view each; Transcribe shows its current step.
const view = computed<View>(() => (nav.mode === 'transcribe' ? nav.step : nav.mode));
const mainEl = useTemplateRef<HTMLElement>('main');
provideFooterSteps(useTemplateRef<HTMLElement>('footerSteps'));

// The remembered project folder: its name for Home, and the project itself if access is still granted.
void useProjectStore().init();

// The browser's Back and Forward move between pages (DECISIONS.md D28).
useBrowserHistory();

// Text copied from a dark page has the light colours.
useLightCopy();

// After a mode or step change, move focus to the new view's heading so keyboard and screen-reader
// users start at the top of the new content. Not on first load.
watch(view, async () => {
  await nextTick();
  mainEl.value?.querySelector<HTMLElement>('h1')?.focus();
});
</script>

<template>
  <div class="app">
    <AppHeader />
    <main ref="main" class="app-main" :class="{ column: nav.mode === 'transcribe' }">
      <UnsavedSummaryNotice />
      <UnsavedGlossaryNotice />
      <component :is="views[view]" />
    </main>
    <!-- Not on Home, which has its own Settings button, nor on Settings itself: the top row already names it. -->
    <footer
      v-if="nav.mode !== 'home' && nav.mode !== 'settings'"
      class="app-footer"
      :class="{ pinned: view === 'output' }"
    >
      <!-- A view's StepFooter puts its buttons here: first, so Tab goes from the page to them, then to Settings. -->
      <div ref="footerSteps" class="footer-steps" />
      <SettingsButton small class="settings" />
    </footer>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  min-height: 100vh;
  padding: var(--space-5) var(--page-gutter);
}

/* A column, so a view can grow to fill it and keep what it pins at the bottom of the window. */
.app-main {
  display: flex;
  flex: 1;
  flex-direction: column;
}

/* The Transcribe steps keep their centred column, as wide as when --content-width included 1rem of padding a side;
   the other pages use the window's width (D31). */
.column {
  width: 100%;
  max-width: calc(var(--content-width) - 2 * var(--space-4));
  margin-inline: auto;
}

/* As wide as Analyse's sidebar, and close under it: ChatPane's Chat | Search toggle sits beside it. */
.app-footer {
  margin-top: calc(var(--space-2) - var(--space-5));
}

.settings {
  width: var(--sidebar-width);
}

/*
 * With a step's buttons, the footer is one row, Settings on the left, pinned to the bottom of the window while a long page
 * scrolls. It covers the page's bottom padding too, so Settings is in the same place on every page.
 */
.app-footer:has(.step-footer) {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--space-3) var(--space-6);
  margin-bottom: calc(-1 * var(--space-5));
  padding-block: var(--space-3) calc(var(--space-5) - 1px); /* the buttons are 2px taller than Settings */
  background: var(--color-bg);
}

/* The page fades out as it scrolls under the footer; on a short page there is nothing under it to fade. */
.app-footer:has(.step-footer)::before {
  position: absolute;
  inset-inline: 0;
  bottom: 100%;
  height: var(--space-5);
  background: linear-gradient(to bottom, transparent, var(--color-bg));
  content: '';
  pointer-events: none;
}

.footer-steps:has(.step-footer) {
  flex: 1;
  order: 1;
  min-width: 0;
  /* The buttons start and end where the centred column does; on the left, only once that is clear of Settings. */
  --column-side: calc((100% - var(--content-width) + 2 * var(--space-4)) / 2);
  margin-right: max(0px, var(--column-side));
  margin-left: max(0px, var(--column-side) - var(--sidebar-width) - var(--space-6));
}

.app-footer:has(.step-footer) .settings {
  flex: none;
}

/*
 * On Output, Settings is pinned, so that it is in reach from anywhere in a long transcript. In a narrow window it has its
 * own row, with the player pinned above it: --footer-height (base.css) is this row's height. Not in a low window, as for
 * the actions at the top.
 */
@media (min-height: 30rem) {
  .app-footer.pinned:not(:has(.step-footer)) {
    position: sticky;
    bottom: 0;
    z-index: 1;
    margin-block: calc(-1 * var(--space-5));
    padding-block: var(--space-2) var(--space-5);
    background: var(--color-bg);
  }
}

/*
 * In a wider window it shares the player's row. It lies over the page, in the space the player leaves for it (AudioBar),
 * and takes no height of its own, so the player reaches the bottom of the window. In a low window too: it costs no room.
 */
@media not (max-width: 48rem) {
  .app:has(.audio-bar) .app-footer.pinned:not(:has(.step-footer)) {
    position: sticky;
    bottom: var(--space-5);
    z-index: 1;
    width: var(--sidebar-width);
    margin-block: calc(-1 * (2.25rem + var(--space-5))) 0;
    padding-block: 0;
  }
}

/* Analyse's sidebar takes the window's width here, with the chat below it. */
@media (max-width: 48rem) {
  .app-footer {
    margin-top: 0;
  }

  .settings {
    width: 100%;
  }

  /* The buttons have their own row above Settings. Only that row is pinned: Settings stays at the page's end. */
  .app-footer:has(.step-footer) {
    bottom: calc(-1 * (2.25rem + var(--space-5)));
    flex-direction: column;
    align-items: stretch;
  }

  .footer-steps:has(.step-footer) {
    order: 0;
    margin-inline: 0;
  }
}
</style>
