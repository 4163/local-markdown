const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const SUBMODULE_DIR = path.join(ROOT_DIR, 'md-reader');
const prodConfig = require(path.join(SUBMODULE_DIR, 'build', 'webpack.prod.js'));

module.exports = {
  ...prodConfig,
  context: SUBMODULE_DIR,
  entry: {
    content: [
      path.join(__dirname, 'reader-diff.mjs'),
      path.join(SUBMODULE_DIR, 'src', 'main.ts'),
    ],
  },
  output: {
    ...prodConfig.output,
    publicPath: 'local-md://assets/',
  },
  resolve: {
    ...prodConfig.resolve,
    modules: [
      path.join(ROOT_DIR, 'node_modules'),
      path.join(SUBMODULE_DIR, 'node_modules'),
      'node_modules',
    ],
    alias: {
      ...(prodConfig.resolve?.alias ?? {}),
      '@md-reader/markdown-it-mermaid': path.join(__dirname, 'mermaid-plugin.mjs'),
      'markdown-it-multimd-table$': path.join(__dirname, 'multimd-table-plugin.mjs'),
      'markdown-it-multimd-table-real': require.resolve('markdown-it-multimd-table', {
        paths: [SUBMODULE_DIR, ROOT_DIR],
      }),
      '@viz-js/viz$': path.resolve(__dirname, 'viz-lazy.mjs'),
      '@viz-js/viz-real': path.resolve(
        path.dirname(require.resolve('@viz-js/viz', { paths: [SUBMODULE_DIR, ROOT_DIR] })),
        '..'
      ),
      'highlight.js$': path.resolve(__dirname, 'hljs-lazy.mjs'),
      'highlight.js-real': require.resolve('highlight.js', {
        paths: [SUBMODULE_DIR, ROOT_DIR],
      }),
      'katex$': path.resolve(__dirname, 'katex-lazy.mjs'),
      'katex-real': require.resolve('katex', {
        paths: [SUBMODULE_DIR, ROOT_DIR],
      }),
      mermaid: path.join(ROOT_DIR, 'node_modules', 'mermaid'),
      '@mermaid-js/layout-elk': path.join(ROOT_DIR, 'node_modules', '@mermaid-js', 'layout-elk'),
    },
  },
};
