import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { ProviderError, type ProviderErrorKind } from '../../providers/errors';
import { useJobStore, type JobStatus as JobStatusValue } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { useSettingsStore } from '../../stores/settings';
import { setUpFoundry } from '../../testing/foundry';
import JobStatus from './JobStatus.vue';

describe('JobStatus', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  const buttons = () => wrapper!.findAll('button').map((b) => b.text());
  const status = () => wrapper!.get('[role="status"]').text();

  function mountIn(state: {
    status: JobStatusValue;
    progress?: { loaded: number; total: number };
    elapsedSec?: number;
  }) {
    const job = useJobStore();
    job.status = state.status;
    if (state.progress) job.progress = state.progress;
    if (state.elapsedSec !== undefined) job.elapsedSec = state.elapsedSec;
    wrapper = mount(JobStatus);
    return job;
  }

  it('shows upload progress, announcing only the phase', () => {
    mountIn({ status: 'uploading', progress: { loaded: 220_200_960, total: 492_830_720 } });
    expect(status()).toBe('Uploading');
    expect(wrapper!.get('.text').text()).toBe('Uploading 44% (210.0 MB of 470.0 MB)');
    const bar = wrapper!.get('progress');
    expect(bar.attributes('aria-label')).toBe('Upload progress');
    expect(bar.attributes('value')).toBe('220200960');
    expect(bar.attributes('max')).toBe('492830720');
    expect(buttons()).toEqual(['Cancel']);
  });

  it('shows the elapsed time while transcribing, outside the live region', () => {
    mountIn({ status: 'processing', elapsedSec: 72 });
    expect(status()).toBe('Transcribing…');
    expect(wrapper!.get('[role="timer"]').text()).toBe('00:01:12');
    expect(wrapper!.text()).toContain('Keep this tab open.');
    expect(wrapper!.find('progress').exists()).toBe(false);
    expect(buttons()).toEqual(['Cancel']);
  });

  describe('on this computer (Phase 36)', () => {
    function mountLocal(progress: { doneSec: number; totalSec: number | null } | null) {
      const job = useJobStore();
      job.runEngine = 'local';
      job.audioProgress = progress;
      return mountIn({ status: 'processing', elapsedSec: 5 });
    }

    it('says it is preparing until the first seconds are done, with no bar', () => {
      mountLocal(null);
      expect(status()).toBe('Preparing…');
      expect(wrapper!.find('progress').exists()).toBe(false);
      expect(wrapper!.text()).toContain('Keep DeScribe open. You can use other apps.');
      expect(wrapper!.text()).not.toContain('Keep this tab open.');
    });

    it('shows the audio done out of the total on a bar, outside the live region', async () => {
      const job = mountLocal(null);
      const region = wrapper!.get('[role="status"]').element;
      job.audioProgress = { doneSec: 750, totalSec: 3490 };
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Transcribing…');
      expect(wrapper!.get('[role="status"]').element).toBe(region);
      const bar = wrapper!.get('progress');
      expect(bar.attributes('aria-label')).toBe('Transcription progress');
      expect(bar.attributes('value')).toBe('750');
      expect(bar.attributes('max')).toBe('3490');
      expect(wrapper!.get('.audio').text()).toBe('00:12:30 of 00:58:10');
      job.audioProgress = { doneSec: 800, totalSec: 3490 };
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Transcribing…');
      expect(wrapper!.get('.audio').text()).toBe('00:13:20 of 00:58:10');
    });

    it('shows the seconds done alone when the total is unknown', () => {
      mountLocal({ doneSec: 61, totalSec: null });
      expect(wrapper!.get('.audio').text()).toBe('00:01:01');
      expect(wrapper!.get('progress').attributes('value')).toBeUndefined();
    });
  });

  describe('with Microsoft Foundry (Phase 42)', () => {
    it('shows the recording being prepared on a bar, outside the live region', () => {
      useJobStore().audioProgress = { doneSec: 750, totalSec: 3720 };
      mountIn({ status: 'converting' });
      expect(status()).toBe('Preparing the recording…');
      expect(wrapper!.get('progress').attributes('aria-label')).toBe('Preparation progress');
      expect(wrapper!.get('progress').attributes('value')).toBe('750');
      expect(wrapper!.get('.audio').text()).toBe('00:12:30 of 01:02:00');
      expect(wrapper!.find('[role="timer"]').exists()).toBe(false);
      expect(buttons()).toEqual(['Cancel']);
    });

    it('shows the seconds alone for a file that doesn’t state its length', () => {
      useJobStore().audioProgress = { doneSec: 61, totalSec: null };
      mountIn({ status: 'converting' });
      expect(wrapper!.get('.audio').text()).toBe('00:01:01');
      expect(wrapper!.get('progress').attributes('value')).toBeUndefined();
    });

    it('names the part while uploading and transcribing, in the same live region', async () => {
      const job = mountIn({ status: 'converting' });
      const region = wrapper!.get('[role="status"]').element;
      job.status = 'uploading';
      job.part = { index: 2, of: 4 };
      job.progress = { loaded: 44, total: 100 };
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Uploading part 2 of 4');
      expect(wrapper!.get('.text').text()).toBe('Uploading part 2 of 4: 44% (44 B of 100 B)');

      job.status = 'processing';
      job.elapsedSec = 72;
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Transcribing part 2 of 4…');
      expect(wrapper!.get('.text').text()).toBe('Transcribing part 2 of 4… 00:01:12');
      expect(wrapper!.find('progress').exists()).toBe(false);
      expect(wrapper!.get('[role="status"]').element).toBe(region);
    });

    describe('a refusal that can end without a new request', () => {
      beforeEach(() => vi.stubGlobal('__DESKTOP__', true));
      afterEach(() => vi.unstubAllGlobals());

      async function mountFailed(error: ProviderError) {
        const settings = useSettingsStore();
        setUpFoundry(settings);
        const job = mountIn({ status: 'error' });
        job.runEngine = 'foundry';
        job.error = error;
        await wrapper!.vm.$nextTick();
        return { job, settings };
      }

      it('offers Try again for one the network can cause, but not for every refusal', async () => {
        const refused = new ProviderError('auth', 'Refused.', {
          status: 403,
          retryOnceFixed: true,
        });
        const { job } = await mountFailed(refused);
        expect(buttons()).toEqual(['Try again']);
        job.error = new ProviderError('auth', 'Refused.', { status: 403 });
        await wrapper!.vm.$nextTick();
        expect(buttons()).toEqual([]);
      });

      it('offers Try again beside Settings once Foundry is set up, and not before', async () => {
        const wrongKey = new ProviderError('auth', 'Wrong key.', {
          status: 401,
          fixIn: 'settings',
          retryOnceFixed: true,
        });
        const { job, settings } = await mountFailed(wrongKey);
        const retry = vi.spyOn(job, 'retry').mockResolvedValue();
        expect(buttons()).toEqual(['Open Settings', 'Try again']);
        expect(wrapper!.findAll('.button-primary').map((b) => b.text())).toEqual(['Open Settings']);

        settings.foundryKey = '';
        await wrapper!.vm.$nextTick();
        expect(buttons()).toEqual(['Open Settings']);
        settings.foundryKey = 'test-key-2';
        await wrapper!.vm.$nextTick();
        await wrapper!.findAll('button')[1]!.trigger('click');
        expect(retry).toHaveBeenCalledOnce();
      });

      it('offers nothing for a refused recording, which would be refused again', async () => {
        await mountFailed(new ProviderError('validation', 'Bad audio.', { status: 400 }));
        expect(buttons()).toEqual([]);
      });
    });
  });

  describe('with several files (Phase 48)', () => {
    const FILE = { index: 2, of: 3, name: 'part2.mp3' };

    it.each<[JobStatusValue, 'elevenlabs' | 'local' | 'foundry', boolean, string]>([
      ['converting', 'foundry', false, 'Preparing file 2 of 3…'],
      ['uploading', 'elevenlabs', false, 'Uploading file 2 of 3'],
      ['uploading', 'foundry', true, 'Uploading file 2 of 3, part 1 of 4'],
      ['processing', 'elevenlabs', false, 'Transcribing file 2 of 3…'],
      ['processing', 'foundry', true, 'Transcribing file 2 of 3, part 1 of 4…'],
      ['processing', 'local', false, 'Preparing file 2 of 3…'],
    ])('%s with %s (in parts: %s): %s', async (state, engine, inParts, text) => {
      const job = mountIn({ status: state, progress: { loaded: 44, total: 100 } });
      job.runEngine = engine;
      job.file = FILE;
      job.part = inParts ? { index: 1, of: 4 } : null;
      await wrapper!.vm.$nextTick();
      expect(status()).toBe(text);
      if (state === 'uploading') {
        expect(wrapper!.get('.text').text()).toBe(`${text}: 44% (44 B of 100 B)`);
      }
    });

    it('goes from file to file in one live region, also on this computer', async () => {
      const job = mountIn({ status: 'processing' });
      job.runEngine = 'local';
      job.file = FILE;
      job.audioProgress = { doneSec: 5, totalSec: 10 };
      await wrapper!.vm.$nextTick();
      const region = wrapper!.get('[role="status"]').element;
      expect(status()).toBe('Transcribing file 2 of 3…');
      job.file = { index: 3, of: 3, name: 'part3.mp3' };
      job.audioProgress = null;
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Preparing file 3 of 3…');
      expect(wrapper!.get('[role="status"]').element).toBe(region);
    });

    it('names the file an error is about, and none if it is about none', async () => {
      const job = mountIn({ status: 'error' });
      job.error = new ProviderError('rate_limit', 'Busy.');
      job.file = FILE;
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('File 2 of 3, part2.mp3: Busy.');
      expect(buttons()).toEqual(['Try again']);
      job.file = null;
      await wrapper!.vm.$nextTick();
      expect(status()).toBe('Busy.');
    });

    it('says Continue after a cancel only while finished files are waiting', async () => {
      const job = useJobStore();
      const canContinue = ref(true);
      vi.spyOn(job, 'canContinue', 'get').mockImplementation(() => canContinue.value);
      const retry = vi.spyOn(job, 'retry').mockResolvedValue();
      mountIn({ status: 'cancelled' });
      expect(status()).toBe('Transcription cancelled.');
      expect(buttons()).toEqual(['Continue']);
      await wrapper!.get('button').trigger('click');
      expect(retry).toHaveBeenCalledOnce();
      canContinue.value = false;
      await wrapper!.vm.$nextTick();
      expect(buttons()).toEqual(['Start again']);
    });
  });

  it('Cancel cancels the job', async () => {
    const job = mountIn({ status: 'processing' });
    const cancel = vi.spyOn(job, 'cancel').mockImplementation(() => {});
    await wrapper!.get('button').trigger('click');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each<[ProviderErrorKind, boolean]>([
    ['auth', false],
    ['validation', false],
    ['quota', true],
    ['rate_limit', true],
    ['server', true],
    ['network', true],
    ['bad_output', true],
    ['unknown', true],
  ])('a %s error offers Try again: %s', (kind, retry) => {
    mountIn({ status: 'error' });
    useJobStore().error = new ProviderError(kind, `The ${kind} message.`);
    return wrapper!.vm.$nextTick().then(() => {
      expect(status()).toBe(`The ${kind} message.`);
      expect(wrapper!.find('svg').exists()).toBe(true);
      expect(buttons()).toEqual(retry ? ['Try again'] : []);
    });
  });

  it('keeps the technical details under the error, out of the announcement', async () => {
    mountIn({ status: 'error' });
    useJobStore().error = new ProviderError('auth', 'ElevenLabs rejected the API key.', {
      status: 401,
      detail: 'invalid_api_key: Invalid API key (request r-7)',
    });
    await wrapper!.vm.$nextTick();
    expect(status()).toBe('ElevenLabs rejected the API key.');
    expect(wrapper!.get('details summary').text()).toBe('Technical details');
    expect(wrapper!.get('details pre').text()).toContain('auth · HTTP 401\ninvalid_api_key');
  });

  it('Try again and Start again retry the run', async () => {
    const job = mountIn({ status: 'error' });
    job.error = new ProviderError('rate_limit', 'Busy.');
    const retry = vi.spyOn(job, 'retry').mockResolvedValue();
    await wrapper!.vm.$nextTick();
    await wrapper!.get('button').trigger('click');

    job.status = 'cancelled';
    await wrapper!.vm.$nextTick();
    expect(status()).toBe('Transcription cancelled.');
    expect(buttons()).toEqual(['Start again']);
    await wrapper!.get('button').trigger('click');
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('offers Settings for a failure fixed there, without Try again (Phase 36)', async () => {
    const job = mountIn({ status: 'error' });
    job.error = new ProviderError(
      'validation',
      "The speech models aren't on this computer any more.",
      {
        fixIn: 'settings',
      },
    );
    await wrapper!.vm.$nextTick();
    expect(buttons()).toEqual(['Open Settings']);
    await wrapper!.get('button').trigger('click');
    expect(useNavStore().mode).toBe('settings');
  });

  describe('a failure on a graphics card (Phase 37)', () => {
    const gpuFailure = () =>
      new ProviderError(
        'server',
        'The graphics card (AMD Radeon 740M Graphics) stopped while transcribing.',
        { retryOn: 'processor', detail: 'gpu: ErrorDeviceLost' },
      );

    afterEach(() => vi.unstubAllGlobals());

    it('names the card and offers Try again and Try on the processor', async () => {
      vi.stubGlobal('__DESKTOP__', true);
      const job = mountIn({ status: 'error' });
      job.error = gpuFailure();
      const retry = vi.spyOn(job, 'retry').mockResolvedValue();
      const onProcessor = vi.spyOn(job, 'retryOnProcessor').mockResolvedValue();
      await wrapper!.vm.$nextTick();
      expect(status()).toBe(
        'The graphics card (AMD Radeon 740M Graphics) stopped while transcribing.',
      );
      expect(buttons()).toEqual(['Try again', 'Try on the processor']);
      await wrapper!.findAll('button')[1]!.trigger('click');
      expect(onProcessor).toHaveBeenCalledOnce();
      expect(retry).not.toHaveBeenCalled();
    });

    it('offers only Try again for any other failure, and in the web build', async () => {
      const job = mountIn({ status: 'error' });
      job.error = gpuFailure();
      await wrapper!.vm.$nextTick();
      expect(buttons()).toEqual(['Try again']);
      wrapper!.unmount();
      vi.stubGlobal('__DESKTOP__', true);
      wrapper = mount(JobStatus);
      job.error = new ProviderError('server', 'Transcribing on this computer stopped.');
      await wrapper.vm.$nextTick();
      expect(buttons()).toEqual(['Try again']);
    });
  });

  it('keeps one live region across status changes, so changes are announced', async () => {
    const job = mountIn({ status: 'uploading', progress: { loaded: 0, total: 10 } });
    const region = wrapper!.get('[role="status"]').element;
    job.status = 'processing';
    await wrapper!.vm.$nextTick();
    expect(wrapper!.get('[role="status"]').element).toBe(region);
    expect(status()).toBe('Transcribing…');
  });
});
