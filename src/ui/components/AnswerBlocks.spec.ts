import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAnswer } from '../../features/agent/answer';
import { makeAgentCorpus } from '../../testing/agentCorpus';
import AnswerBlocks from './AnswerBlocks.vue';
import QuoteCard from './QuoteCard.vue';

describe('AnswerBlocks', () => {
  let wrapper: VueWrapper | null = null;
  const corpus = makeAgentCorpus();

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  const show = (text: string) => {
    wrapper = mount(AnswerBlocks, { props: { blocks: parseAnswer(text, corpus), corpus } });
    return wrapper;
  };

  it('renders paragraphs, headings, both kinds of list, bold and italic', () => {
    show(
      [
        '## Charging',
        '',
        'Most people charge **every night**, some *in the kitchen*.',
        '',
        '- by the bed',
        '- _with help_',
        '',
        '1. first',
        '2. second',
      ].join('\n'),
    );
    expect(wrapper!.get('h3').text()).toBe('Charging');
    expect(wrapper!.get('p strong').text()).toBe('every night');
    expect(wrapper!.get('p em').text()).toBe('in the kitchen');
    expect(wrapper!.findAll('ul li').map((li) => li.text())).toEqual(['by the bed', 'with help']);
    expect(wrapper!.get('ul li em').text()).toBe('with help');
    expect(wrapper!.findAll('ol li').map((li) => li.text())).toEqual(['first', 'second']);
  });

  it('shows a line break as a newline in the text, and bold italic as both', () => {
    show('By the bed,  \nevery ***single*** night.\n\n- Cost  \n  and time');
    expect(wrapper!.get('p').element.textContent).toBe('By the bed,\nevery single night.');
    expect(wrapper!.get('p strong > em').text()).toBe('single');
    expect(wrapper!.get('li').element.textContent).toBe('Cost\nand time');
  });

  it('breaks out a list written on one line, nests lists, and goes on with the numbers', () => {
    show(
      [
        'We need to improve: - How we talk to customers - Our landing page',
        '',
        '1. Cost',
        '   - Batteries',
        '<quote ref="s1/t4">Every night.</quote>',
        '2. Time',
      ].join('\n'),
    );
    expect(wrapper!.get('p').text()).toBe('We need to improve:');
    expect(wrapper!.findAll('.answer-blocks > ul > li').map((li) => li.text())).toEqual([
      'How we talk to customers',
      'Our landing page',
    ]);
    expect(wrapper!.get('ol > li > ul > li').text()).toBe('Batteries');
    expect(wrapper!.findAll('ol').map((ol) => ol.attributes('start'))).toEqual([undefined, '2']);
  });

  it('shows text that looks like HTML as text, never as elements', () => {
    show('Try <script>alert(1)</script> and <b>bold</b> or <img src=x onerror=alert(1)>.');
    const p = wrapper!.get('p');
    expect(p.text()).toBe(
      'Try <script>alert(1)</script> and <b>bold</b> or <img src=x onerror=alert(1)>.',
    );
    expect(wrapper!.find('script').exists()).toBe(false);
    expect(wrapper!.find('b').exists()).toBe(false);
    expect(wrapper!.find('img').exists()).toBe(false);
  });

  const labels = (card: Pick<VueWrapper, 'findAll'>) =>
    card.findAll('button').map((b) => b.attributes('aria-label')?.split(':')[0]);

  it('shows a verified quote in the transcript’s words, with its session, Copy and Open', () => {
    show('Mary said:\n<quote ref="s1/t2">i put them on the charger by the bed</quote>');
    const card = wrapper!.getComponent(QuoteCard);
    expect(card.props()).toMatchObject({
      text: 'I put them on the charger by the bed',
      check: 'verified',
      speaker: 'Mary',
      start: 61,
      sessionTitle: 'P01 – kitchen interview, Leeds',
      translatedFrom: null,
      at: { sessionId: 'session-1', turnId: 't2' },
    });
    expect(card.props('citation')).toContain('— Mary, 00:01:01, P01 – kitchen interview, Leeds');
    expect(labels(card)).toEqual(['Copy quote', 'Open in transcript']);
  });

  it('says a translated quote is translated', () => {
    show('<quote ref="s2/t2">In the evening I put them on the charger.</quote>');
    expect(wrapper!.getComponent(QuoteCard).props('translatedFrom')).toBe('deu');
  });

  it('marks a quote that was not found, with its session and Open when the ref is known', () => {
    show(
      '<quote ref="s1/t2">I charge them at the office</quote>\n<quote ref="s9/t1">Invented</quote>',
    );
    const [changed, unknown] = wrapper!.findAllComponents(QuoteCard);
    expect(changed!.props()).toMatchObject({
      text: 'I charge them at the office',
      check: 'not_found',
      speaker: null,
      sessionTitle: 'P01 – kitchen interview, Leeds',
      citation: null,
    });
    expect(changed!.text()).toContain('Not found in the transcript');
    expect(labels(changed!)).toEqual(['Open in transcript']);
    expect(unknown!.props('sessionTitle')).toBeNull();
    expect(unknown!.props('at')).toBeNull();
    expect(unknown!.find('button').exists()).toBe(false);
  });

  it('marks a quote whose left-out words could change it, in the model’s words, with no Copy', () => {
    show('<quote ref="s1/t2">I put … like my phone</quote>');
    const card = wrapper!.getComponent(QuoteCard);
    expect(card.props()).toMatchObject({
      text: 'I put … like my phone',
      check: 'unsafe_omission',
      sessionTitle: 'P01 – kitchen interview, Leeds',
      citation: null,
    });
    expect(card.text()).toContain('Left-out words may change the meaning');
    expect(labels(card)).toEqual(['Open in transcript']);
  });
});
