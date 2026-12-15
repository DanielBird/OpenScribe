// The user's Foundry resource, and the two addresses DeScribe calls on it (Phase 42, decision 2). Only the resource's
// name is kept, and both addresses are built from it, so nothing the user pastes becomes a host. The web build must
// contain none of these hosts (decision 10): code it shares reaches `parseFoundryResource` and the addresses only
// behind `__DESKTOP__`.

const SPEECH_HOST = 'cognitiveservices.azure.com';
const CLAUDE_HOST = 'services.ai.azure.com';
/** The hosts a resource's *Keys and Endpoint* page shows. DeScribe calls only the first two. */
const ENDPOINT_HOSTS = [SPEECH_HOST, CLAUDE_HOST, 'openai.azure.com'];

/** The newest version with a reference page (docs/reference/foundry.md). */
export const FOUNDRY_SPEECH_API_VERSION = '2025-10-15';

/** 2–64 lowercase letters, digits and hyphens, with no hyphen at either end. */
export function isFoundryResourceName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(name);
}

/**
 * The forms of Azure's keys: 32 hex digits, or a longer run of letters and digits than any name. Taken for a name, a key
 * would be saved outside secrets.ts and sent as part of a host or a request.
 */
const looksLikeKey = (text: string) => /^([0-9a-f]{32}|[0-9a-z]{65,})$/i.test(text);

/** The resource's name from an endpoint of the resource or the bare name; null for anything else (decision 2). */
export function parseFoundryResource(input: string): string | null {
  const text = input.trim().toLowerCase();
  if (looksLikeKey(text)) return null;
  if (isFoundryResourceName(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = ENDPOINT_HOSTS.find((h) => url.hostname.endsWith(`.${h}`));
  if (host === undefined) return null;
  const name = url.hostname.slice(0, -(host.length + 1));
  return isFoundryResourceName(name) ? name : null;
}

/** The deployment's name as it is sent ('' for none, which means the model's id); null for a key pasted in its place. */
export function parseFoundryDeployment(input: string): string | null {
  const text = input.trim();
  return looksLikeKey(text) ? null : text;
}

/** Where a recording is transcribed. */
export function speechUrl(resource: string): string {
  return `https://${resource}.${SPEECH_HOST}/speechtotext/transcriptions:transcribe?api-version=${FOUNDRY_SPEECH_API_VERSION}`;
}

/** Claude's base address: for tests and Technical details, since the SDK builds its own from the resource's name. */
export function claudeBaseUrl(resource: string): string {
  return `https://${resource}.${CLAUDE_HOST}/anthropic`;
}
