import { describe, expect, it } from 'vitest';
import { claudeBaseUrl, isFoundryResourceName, parseFoundryResource, speechUrl } from './resource';

describe('parseFoundryResource', () => {
  it.each([
    ['the Foundry endpoint', 'https://contoso.services.ai.azure.com/'],
    ['a project endpoint', 'https://contoso.services.ai.azure.com/api/projects/interviews'],
    ['the speech endpoint', 'https://contoso.cognitiveservices.azure.com/'],
    ['the Azure OpenAI endpoint', 'https://contoso.openai.azure.com/openai/v1?api-version=1#x'],
    ['no trailing slash', 'https://contoso.services.ai.azure.com'],
    ['upper case', 'HTTPS://Contoso.Services.AI.Azure.com/Anthropic'],
    ['spaces around it', '  https://contoso.services.ai.azure.com/ \n'],
    ['the bare name', 'contoso'],
    ['the bare name in upper case', ' Contoso '],
  ])('takes %s', (_, input) => {
    expect(parseFoundryResource(input)).toBe('contoso');
  });

  it('keeps digits and hyphens, and names of 2 and 64 characters', () => {
    for (const name of ['my-team-2', '42', 'a'.repeat(64)]) {
      expect(parseFoundryResource(name)).toBe(name);
    }
  });

  it.each([
    ['nothing', ''],
    ['spaces', '   '],
    ['another host', 'https://contoso.example.com/'],
    [
      'a host that only contains an Azure one',
      'https://contoso.services.ai.azure.com.example.com/',
    ],
    ['a host that only ends like an Azure one', 'https://evilservices.ai.azure.com/'],
    ['another host behind a user name', 'https://contoso.services.ai.azure.com@example.com/'],
    ['a regional endpoint', 'https://swedencentral.api.cognitive.microsoft.com/'],
    ['http', 'http://contoso.services.ai.azure.com/'],
    ['an IP address', 'https://10.0.0.1/'],
    ['a bare IP address', '10.0.0.1'],
    ['a host without https', 'contoso.services.ai.azure.com'],
    ['a host without a name', 'https://services.ai.azure.com/'],
    ['a name with a subdomain', 'https://a.contoso.services.ai.azure.com/'],
    ['a name of 1 character', 'a'],
    ['a name of 65 characters', 'a'.repeat(65)],
    ['a hyphen first', '-contoso'],
    ['a hyphen last', 'contoso-'],
    ['a hyphen first in a host', 'https://-contoso.services.ai.azure.com/'],
    ['a path after the name', 'contoso/evil'],
    ['a space in the name', 'con toso'],
    ['a key of 32 hex digits', '0123456789abcdef0123456789ABCDEF'],
  ])('refuses %s', (_, input) => {
    expect(parseFoundryResource(input)).toBeNull();
  });
});

describe('isFoundryResourceName', () => {
  it('takes only the form that is saved', () => {
    expect(isFoundryResourceName('contoso-2')).toBe(true);
    for (const bad of ['', 'Contoso', 'example.com/', 'contoso\n', 'https://contoso']) {
      expect(isFoundryResourceName(bad)).toBe(false);
    }
  });
});

describe('the addresses', () => {
  it('are on the resource', () => {
    expect(speechUrl('contoso')).toBe(
      'https://contoso.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
    );
    expect(claudeBaseUrl('contoso')).toBe('https://contoso.services.ai.azure.com/anthropic');
  });
});
