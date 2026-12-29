// Cindy already holds the request, and one answer of the worker is limited in
// size. Only new and changed items travel back, the rest as index ranges.
export function patchOf(request, outgoing) {
  const list = ['messages', 'input', 'contents'].find(key => Array.isArray(request[key]) && Array.isArray(outgoing[key]));
  const places = new Map(request[list].map((item, index) => [item, index])), items = [];
  for (const item of outgoing[list]) {
    const at = places.get(item), last = items.at(-1);
    if (at === undefined) items.push({ item });
    else if (Array.isArray(last) && last[1] === at) last[1]++;
    else items.push([at, at + 1]);
  }
  const fields = Object.fromEntries(Object.entries(outgoing).filter(([key, value]) => key !== list && value !== request[key]));
  return { list, items, fields };
}
