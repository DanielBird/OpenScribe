import { inject, provide, shallowRef, type InjectionKey, type Ref } from 'vue';

/** The place in App.vue's footer where a view's StepFooter puts its buttons; null while there is no footer. */
const FOOTER_STEPS: InjectionKey<Readonly<Ref<HTMLElement | null>>> = Symbol('footer steps');

export function provideFooterSteps(place: Readonly<Ref<HTMLElement | null>>): void {
  provide(FOOTER_STEPS, place);
}

export function useFooterSteps(): Readonly<Ref<HTMLElement | null>> {
  return inject(FOOTER_STEPS, () => shallowRef(null), true);
}
