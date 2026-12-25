// What is chosen lives in the address: ?name=<recording>&t=<seconds>&lang=ko (the piece is the one at t). Never a secret.
export const url = {
  get: (name: string) => new URLSearchParams(location.search).get(name) ?? '',
  set(values: Record<string, string | number>) {
    const query = new URLSearchParams(location.search);
    for (const [name, value] of Object.entries(values)) query.set(name, String(value));
    const next = `${location.pathname}?${query}`;
    if (next !== location.pathname + location.search) history.replaceState(null, '', next);
  },
};
