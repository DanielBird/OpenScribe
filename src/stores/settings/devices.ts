// Where the models on this computer run, in the desktop app: the graphics cards Rust lists, and the choice among them for
// the speech models (Phase 37) and for Gemma (Phase 40). The choices themselves are preferences (prefs.ts).
import { computed, shallowRef, type Ref } from 'vue';
import { cardLabel, type GpuChoice } from '../../domain/gpuCard';
import { getLocalSttBridge } from '../../providers/index';
import type { GpuDevice } from '../../providers/transcription/local/bridge';

/** One choice in Settings' **Run on** group: the processor, or a graphics card. */
interface DeviceOption {
  id: string;
  label: string;
  choice: 'cpu' | GpuChoice;
}

const PROCESSOR_OPTION: DeviceOption = { id: 'cpu', label: 'Processor', choice: 'cpu' };

/**
 * The processor, then each card in ggml's order. `nth` counts the earlier cards with the same name, and only a repeated
 * name gets a number in its label (`cardLabel`), so two identical cards can be told apart.
 */
function deviceOptionsFor(devices: readonly GpuDevice[]): DeviceOption[] {
  return [PROCESSOR_OPTION, ...cardOptionsFor(devices)];
}

/** One card in Gemma's **Run on** group (Phase 40): there is no processor choice for it. */
interface CardOption {
  id: string;
  label: string;
  choice: GpuChoice;
  kind: GpuDevice['kind'];
}

/** Each card in ggml's order, numbered as in the speech models' **Run on**. */
function cardOptionsFor(devices: readonly GpuDevice[]): CardOption[] {
  const seen = new Map<string, number>();
  return devices.map((device, index): CardOption => {
    const nth = seen.get(device.name) ?? 0;
    seen.set(device.name, nth + 1);
    return {
      id: `gpu-${index}`,
      label: cardLabel({ name: device.name, nth }),
      choice: { name: device.name, nth },
      kind: device.kind,
    };
  });
}

const sameCard = (a: GpuChoice, b: GpuChoice) => a.name === b.name && a.nth === b.nth;

/** The saved choices. Each is kept while its card is gone, so it comes back with it. */
export interface SavedDevices {
  /** Sent with every run on this computer: Rust uses the processor when the card is gone. */
  localDevice: Ref<'cpu' | GpuChoice>;
  /** Sent with every Gemma request. */
  llmDevice: Ref<GpuChoice | undefined>;
}

export function createDevices({ localDevice, llmDevice }: SavedDevices) {
  // --- Where the models run (Phase 37) ------------------------------------------------------------

  /**
   * Saves a choice in **Run on**. Settings calls it on `click` as well as `change`, since a click on the radio already
   * checked (**Processor**, while the saved card is gone) fires no `change` (audit GPU-4). The same choice again is a
   * no-op, so the second event writes nothing.
   */
  function setLocalDevice(choice: 'cpu' | GpuChoice): void {
    const saved = localDevice.value;
    if (choice === 'cpu' || saved === 'cpu' ? choice === saved : sameCard(choice, saved)) return;
    localDevice.value = choice === 'cpu' ? 'cpu' : { name: choice.name, nth: choice.nth };
  }
  /** The graphics cards Rust last listed. Empty until Settings asks, and without a card or Vulkan. */
  const gpuDevices = shallowRef<GpuDevice[]>([]);
  let listing: Promise<void> | null = null;
  /** Asks Rust for the cards (Settings, when the models are ready). Nothing asks at launch (decision 2). */
  function refreshDevices(): Promise<void> {
    if (!__DESKTOP__) return Promise.resolve();
    const bridge = getLocalSttBridge();
    if (!bridge) return Promise.resolve();
    listing ??= bridge
      .devices()
      .then((devices) => {
        gpuDevices.value = devices;
      })
      .catch((cause: unknown) => {
        gpuDevices.value = [];
        console.warn('DeScribe: the graphics cards could not be listed', cause);
      })
      .finally(() => {
        listing = null;
      });
    return listing;
  }
  const deviceOptions = computed(() => deviceOptionsFor(gpuDevices.value));
  /** The option checked in Settings: the saved card if it's listed, else the processor (decision 4). */
  const checkedDevice = computed<DeviceOption>(() => {
    const saved = localDevice.value;
    if (saved === 'cpu') return PROCESSOR_OPTION;
    return (
      deviceOptions.value.find((o) => o.choice !== 'cpu' && sameCard(o.choice, saved)) ??
      PROCESSOR_OPTION
    );
  });

  // --- Where Gemma runs (Phase 40, decision 5) -----------------------------------------------------

  /** Saves a choice in Gemma's **Run on**; the same choice again is a no-op (audit GPU-4's `click` and `change`). */
  function setLlmDevice(choice: GpuChoice): void {
    const saved = llmDevice.value;
    if (saved && sameCard(saved, choice)) return;
    llmDevice.value = { name: choice.name, nth: choice.nth };
  }
  const llmDeviceOptions = computed(() => cardOptionsFor(gpuDevices.value));
  /** The card checked in Settings: the saved one if it's listed, else the first dedicated card, else the first. */
  const checkedLlmDevice = computed<CardOption | null>(() => {
    const options = llmDeviceOptions.value;
    const saved = llmDevice.value;
    return (
      (saved && options.find((o) => sameCard(o.choice, saved))) ||
      options.find((o) => o.kind === 'gpu') ||
      options[0] ||
      null
    );
  });

  return {
    setLocalDevice,
    gpuDevices,
    refreshDevices,
    deviceOptions,
    checkedDevice,
    setLlmDevice,
    llmDeviceOptions,
    checkedLlmDevice,
  };
}
