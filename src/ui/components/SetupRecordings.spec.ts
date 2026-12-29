import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRecordingStore } from '../../stores/recording';
import { probedRecording } from '../../testing/recording';
import SetupRecordings from './SetupRecordings.vue';

const probeDuration = vi.hoisted(() => vi.fn<() => Promise<number | null>>());
vi.mock('../../media/probeDuration', () => ({ probeDuration }));

const wav = (name: string) => new File(['x'], name, { type: 'audio/wav' });
const part = (name: string, durationSec: number | null = 5) =>
  probedRecording(wav(name), durationSec);

describe('SetupRecordings', () => {
  let wrapper: VueWrapper;

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    probeDuration.mockReset().mockResolvedValue(5);
    wrapper = mount(SetupRecordings, { attachTo: document.body });
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = '';
  });

  const drop = async (...names: string[]) => {
    await wrapper.get('[data-testid="drop-zone"]').trigger('drop', {
      dataTransfer: { types: ['Files'], files: names.map(wav) },
    });
    await flushPromises();
  };
  const dialog = () => wrapper.find('dialog[open]');
  const button = (name: string) => wrapper.findAll('button').find((b) => b.text() === name)!;
  const press = async (name: string) => {
    (button(name).element as HTMLElement).focus();
    await button(name).trigger('click');
    await flushPromises();
  };
  const done = async () => {
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
  };
  const onSetup = () => useRecordingStore().recordings.map((r) => r.file.name);
  const focused = () => document.activeElement?.textContent?.trim();

  it('puts one file on Setup without asking for an order, and removes it', async () => {
    await drop('a.wav');
    expect(dialog().exists()).toBe(false);
    const details = wrapper.get('dl').text();
    expect(details).toContain('a.wav');
    expect(details).toContain('1 B');
    expect(details).toContain('00:00:05');
    await press('Remove');
    expect(onSetup()).toEqual([]);
    expect(focused()).toBe('Choose files…');
  });

  it('asks for the order of several, sorted by name, and shows them after Done', async () => {
    await drop('part10.wav', 'part2.wav');
    expect(
      dialog()
        .findAll('.file-name')
        .map((el) => el.text()),
    ).toEqual(['part2.wav', 'part10.wav']);
    expect(onSetup()).toEqual([]);
    await done();
    expect(dialog().exists()).toBe(false);
    expect(onSetup()).toEqual(['part2.wav', 'part10.wav']);
    const details = wrapper.get('dl').text();
    expect(details).toContain('part2');
    expect(details).toContain('00:00:10');
    expect(focused()).toBe('Edit order…');
  });

  it('leaves Setup as it was after Cancel, from a first choice and from another', async () => {
    await drop('a.wav', 'b.wav');
    await wrapper.get('dialog').trigger('cancel');
    await flushPromises();
    expect(onSetup()).toEqual([]);
    expect(focused()).toBe('Choose files…');

    const recording = useRecordingStore();
    recording.setRecordings([part('a.wav'), part('b.wav')], 'Anna');
    await flushPromises();
    const before = recording.recordings;
    await drop('c.wav', 'd.wav');
    await press('Cancel');
    expect([recording.recordings, recording.sessionName]).toEqual([before, 'Anna']);
  });

  it('opens the window again with the order and the name, and gives focus back on Cancel', async () => {
    const recording = useRecordingStore();
    recording.setRecordings([part('b.wav'), part('a.wav')], 'Anna');
    await flushPromises();
    await press('Edit order…');
    expect(
      dialog()
        .findAll('.file-name')
        .map((el) => el.text()),
    ).toEqual(['b.wav', 'a.wav']);
    expect(dialog().get<HTMLInputElement>('input:not([type="file"])').element.value).toBe('Anna');
    await press('Cancel');
    expect(focused()).toBe('Edit order…');
  });

  it('makes it an ordinary recording when one file is left', async () => {
    await drop('a.wav', 'b.wav');
    await dialog().get('[aria-label="Remove a.wav"]').trigger('click');
    await done();
    expect(onSetup()).toEqual(['b.wav']);
    expect(useRecordingStore().sessionName).toBe('');
    expect(focused()).toBe('Choose other files…');
  });

  it('stops saying why a choice was refused once the recordings are removed or edited', async () => {
    const alert = () => wrapper.find('[role="alert"]');
    const tooMany = Array.from({ length: 21 }, (_, i) => `${i}.wav`);
    await drop('a.wav');
    await drop(...tooMany);
    expect(alert().text()).toBe('Choose up to 20 files.');
    expect(onSetup()).toEqual(['a.wav']);
    await press('Remove');
    expect(alert().exists()).toBe(false);

    await drop('a.wav', 'b.wav');
    await done();
    await drop(...tooMany);
    expect(alert().exists()).toBe(true);
    await press('Edit order…');
    expect(alert().exists()).toBe(false);
    await done();
    expect(alert().exists()).toBe(false);
  });

  it('ignores Enter held down from the window, which would open it again', async () => {
    await drop('a.wav', 'b.wav');
    await done();
    const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
    button('Edit order…').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('has an unknown total when one length is unknown', async () => {
    useRecordingStore().setRecordings([part('a.wav'), part('b.wav', null)], '');
    await flushPromises();
    expect(wrapper.findAll('dl > div').at(-1)!.text()).toBe('Totalunknown');
  });

  it('says which of several files an error is about, and warns only about a single one', async () => {
    const issues = () => wrapper.findAll('.issues li').map((li) => li.text());
    const recording = useRecordingStore();
    recording.setRecordings([part('a.wav', null), part('long.wav', 11 * 3600)], '');
    await flushPromises();
    expect(issues()).toEqual([
      expect.stringMatching(/^Error: long\.wav: The recording is too long/),
    ]);
    recording.setRecordings([part('a.wav', null)], '');
    await flushPromises();
    expect(issues()).toEqual([expect.stringMatching(/^Warning: The recording's length/)]);
  });
});
