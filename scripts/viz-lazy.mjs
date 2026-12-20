let vizPromise = null;

async function loadViz() {
  const mod = await import('@viz-js/viz-real');
  const viz = await mod.instance();
  return {
    renderSVGElement(source) {
      return viz.renderSVGElement(source, { graphAttributes: { bgcolor: 'transparent' } });
    },
  };
}

export function instance() {
  vizPromise ??= loadViz().catch((err) => {
    vizPromise = null;
    throw err;
  });
  return vizPromise;
}

window.__lmPrewarmGraphviz = instance;
