// The suite runs as CommonJS, and yoga-layout and react-native-web ship only ES modules, so jest
// compiles them here. It uses this package's Babel rather than babel-jest,
// which loads whichever @babel/core sits at the workspace root.
import { transformSync, version as babelVersion } from '@babel/core';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { version as nodeVersion } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Jest's default key misses this file and the Babel it runs, so an edit to
// either would keep serving the old compiled modules until --clearCache.
const self = readFileSync(fileURLToPath(import.meta.url));

export default {
  getCacheKey(source, filename, { configString }) {
    return createHash('sha256')
      .update(self)
      .update(babelVersion)
      .update(nodeVersion)
      .update(configString)
      .update(filename)
      .update(source)
      .digest('hex');
  },
  process(source, filename) {
    const result = transformSync(source, {
      filename,
      babelrc: false,
      configFile: false,
      sourceMaps: 'inline',
      presets: [['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }]],
      plugins: [
        // The wasm loader reads import.meta.url only to find a sibling file it
        // never fetches: the module is inlined as base64.
        () => ({
          visitor: {
            MetaProperty(path) {
              if (path.node.meta.name !== 'import') return; // new.target
              const parent = path.parentPath;
              if (
                parent.isMemberExpression({ object: path.node, computed: false }) &&
                parent.get('property').isIdentifier({ name: 'url' })
              ) {
                parent.replaceWithSourceString(JSON.stringify(pathToFileURL(filename).href));
                return;
              }
              // Anything else (import.meta.resolve, .dirname, a bare import.meta)
              // has no CommonJS equivalent here: fail the upgrade that brings it.
              throw path.buildCodeFrameError(
                `esm-to-cjs: only import.meta.url is supported (in ${filename})`
              );
            },
          },
        }),
      ],
    });
    return { code: result.code, map: result.map };
  },
};
