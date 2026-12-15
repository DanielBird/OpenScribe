// One HTTP request by XMLHttpRequest (DECISIONS.md T2: fetch can't report upload progress). It knows no provider: each
// provider's transport.ts says in its own words why a request failed.

export interface XhrReply {
  status: number;
  bodyText: string;
  /** A reply header, or null if there is none or CORS hides it. */
  header(name: string): string | null;
}

/** A request without a reply: the user cancelled it, or the connection failed. */
export class XhrFailure extends Error {
  constructor(public readonly reason: 'aborted' | 'network') {
    super(reason);
    this.name = 'XhrFailure';
  }
}

export interface XhrOptions {
  signal?: AbortSignal;
  /** `total` is 0 while the browser doesn't know it. */
  onUploadProgress?: (loaded: number, total: number) => void;
  onUploadDone?: () => void;
}

/** Read from the list of headers: asking for one that CORS hides writes an error to the console. */
function headerFrom(list: string, name: string): string | null {
  const prefix = `${name.toLowerCase()}:`;
  const line = list.split('\r\n').find((l) => l.toLowerCase().startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim();
}

/** Resolves for any HTTP status. Rejects only with an XhrFailure. */
export function sendXhr(
  method: 'GET' | 'POST',
  url: string,
  body: FormData | null,
  headers: Record<string, string>,
  { signal, onUploadProgress, onUploadDone }: XhrOptions,
): Promise<XhrReply> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new XhrFailure('aborted'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbortSignal = () => xhr.abort();
    const settle = (fn: () => void) => {
      signal?.removeEventListener('abort', onAbortSignal);
      fn();
    };

    xhr.open(method, url);
    xhr.timeout = 0; // no client timeout: transcribing a long file can take many minutes
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);

    if (body) {
      xhr.upload.onprogress = (e) => onUploadProgress?.(e.loaded, e.lengthComputable ? e.total : 0);
      xhr.upload.onload = () => onUploadDone?.();
    }
    xhr.onload = () =>
      settle(() =>
        resolve({
          status: xhr.status,
          bodyText: xhr.responseText,
          header: (name) => headerFrom(xhr.getAllResponseHeaders(), name),
        }),
      );
    xhr.onerror = () => settle(() => reject(new XhrFailure('network')));
    xhr.ontimeout = xhr.onerror;
    xhr.onabort = () => settle(() => reject(new XhrFailure('aborted')));

    signal?.addEventListener('abort', onAbortSignal, { once: true });
    xhr.send(body);
  });
}
