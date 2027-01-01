import { computed, type ComputedRef } from 'vue';
import { useChatStore } from '../../stores/chat';
import { usePipelineStore } from '../../stores/pipeline';

/** Opening another project cancels this work: the pipeline and the chat belong to the project they started in (D49). */
export function useProjectLock(): ComputedRef<boolean> {
  const pipeline = usePipelineStore();
  const chat = useChatStore();
  return computed(() => pipeline.isBusy || chat.running);
}
