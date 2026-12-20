export const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

export function* changedRuns(changes) {
  let index = 0;
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    if (!change.removed && !change.added) {
      index += change.count;
      continue;
    }
    const removed = change.removed ? change.value : [];
    const added = change.added ? change.value : changes[i + 1]?.added ? changes[++i].value : [];
    yield { removed, added, index };
    index += added.length;
  }
}
