let vizModulePromise = null;

export async function instance() {
  if (!vizModulePromise) {
    vizModulePromise = import('@viz-js/viz-real').catch((err) => {
      vizModulePromise = null;
      throw err;
    });
  }
  const mod = await vizModulePromise;
  return mod.instance();
}
