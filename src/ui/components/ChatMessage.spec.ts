import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseAnswer } from '../../features/agent/answer';
import { ProviderError } from '../../providers/errors';
import { NO_USAGE } from '../../providers/llm/types';
import type { ChatAssistantMessage } from '../../stores/chat';
import { agentSessions, makeAgentCorpus } from '../../testing/agentCorpus';
import { createCorpusReader } from '../../features/agent/corpus';
import type { ChatMention } from '../../domain/chat';
import { resetProjectUi, useProjectUi } from '../composables/useProjectUi';
import ChatMessage from './ChatMessage.vue';

const corpus = makeAgentCorpus();
const ANSWER = 'Mary charges them by the bed.';

const answer = (patch: Partial<ChatAssistantMessage> = {}): ChatAssistantMessage => ({
  role: 'assistant',
  id: 'a1',
  text: ANSWER,
  blocks: parseAnswer(ANSWER, corpus),
  activity: [],
  usage: NO_USAGE,
  costUsd: null,
  status: 'done',
  error: null,
  ...patch,
});

const show = (message: ChatAssistantMessage) => mount(ChatMessage, { props: { message, corpus } });

describe('ChatMessage', () => {
  // The error's technical details read the saved keys, to keep them out.
  beforeEach(() => {
    setActivePinia(createPinia());
    resetProjectUi();
  });

  it('shows a question as plain text', () => {
    const wrapper = mount(ChatMessage, {
      props: { message: { role: 'user', id: 'q1', text: 'Where do they charge it?' }, corpus },
    });
    expect(wrapper.get('.question').element.textContent).toBe('Where do they charge it?');
    expect(wrapper.find('button').exists()).toBe(false);
  });

  describe('a session named with @ (Phase 49)', () => {
    const P01 = { key: 's1', label: 'P01 – kitchen interview, Leeds' };
    const P02 = { key: 's2', label: 'P02 – home visit, Hamburg' };
    const idOf = (key: string) => corpus.byKey(key)!.text.sessionId;

    const showQuestion = (text: string, mentions: ChatMention[], reader = corpus) =>
      mount(ChatMessage, {
        props: { message: { role: 'user', id: 'q1', text, mentions }, corpus: reader },
      });
    const names = (wrapper: ReturnType<typeof showQuestion>) =>
      wrapper.findAll('[role=button]').map((b) => b.element.textContent);

    it('is a button that shows its summary, and the text stays as it was typed', async () => {
      const text = `What did  @${P01.label}, say?\n\n(@${P02.label.toUpperCase()}) and @${P01.label}`;
      const wrapper = showQuestion(text, [P01, P02]);
      expect(wrapper.get('.question').element.textContent).toBe(text);
      expect(names(wrapper)).toEqual([
        `@${P01.label}`,
        `@${P02.label.toUpperCase()}`,
        `@${P01.label}`,
      ]);

      const ui = useProjectUi();
      await wrapper.findAll('[role=button]')[1]!.trigger('click');
      expect(ui.selected).toBe(idOf('s2'));
      await wrapper.findAll('[role=button]')[2]!.trigger('click');
      expect(ui.selected).toBe(idOf('s1'));

      for (const key of ['Enter', ' ']) {
        ui.selected = null;
        await wrapper.findAll('[role=button]')[1]!.trigger('keydown', { key });
        expect(ui.selected).toBe(idOf('s2'));
      }
    });

    it('is plain text while its session is not in the project', async () => {
      const text = `Ask @${P01.label} and @${P02.label}`;
      const wrapper = showQuestion(text, [P01, P02]);
      const keys = Object.fromEntries(corpus.sessions.map((s) => [s.text.sessionId, s.key]));
      const left = agentSessions().filter((s) => s.sessionId !== idOf('s1'));
      await wrapper.setProps({ corpus: createCorpusReader(left, new Map(), keys) });
      expect(names(wrapper)).toEqual([`@${P02.label}`]);
      expect(wrapper.get('.question').element.textContent).toBe(text);

      await wrapper.setProps({ corpus });
      expect(names(wrapper)).toHaveLength(2);
      await wrapper.setProps({ corpus: null });
      expect(names(wrapper)).toEqual([]);
    });

    it('is never another session whose title its own starts with', () => {
      const gone = { key: 's9', label: 'P01 – kitchen interview, Leeds again' };
      expect(names(showQuestion(`Ask @${gone.label}`, [P01, gone]))).toEqual([]);
    });
  });

  it('shows an answer, and says when it was stopped', () => {
    expect(show(answer()).text()).toContain(ANSWER);
    expect(
      show(answer({ status: 'stopped' }))
        .get('.status')
        .text(),
    ).toBe('Stopped');
  });

  it('shows an error with Try again and its technical details', async () => {
    const wrapper = show(
      answer({
        text: '',
        blocks: [],
        status: 'error',
        error: new ProviderError(
          'rate_limit',
          'Too many requests. Wait a minute, then try again.',
          {
            status: 429,
            detail:
              'rate_limit_error: Number of request tokens has exceeded your per-minute rate limit',
          },
        ),
      }),
    );
    expect(wrapper.get('.error p').text()).toBe(
      'Too many requests. Wait a minute, then try again.',
    );
    expect(wrapper.get('.error details pre').text()).toContain(
      'rate_limit · HTTP 429\nrate_limit_error: Number of request tokens',
    );
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });
});
