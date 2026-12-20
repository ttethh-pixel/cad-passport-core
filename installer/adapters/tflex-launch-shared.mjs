// Install as mcp/launch-dsh.mjs in a DSH kit. No bundled Core dependency.
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {registerHooks} from 'node:module';
import {resolveActiveCore} from './installed-core.mjs';

try {
  const selected = resolveActiveCore();
  // The whole stdio process uses exactly one verified immutable Core version.
  registerHooks({resolve(specifier, context, nextResolve) {
    if (specifier === 'cad-passport-core' || specifier.startsWith('cad-passport-core/')) {
      const key = specifier === 'cad-passport-core' ? '.' : './' + specifier.slice('cad-passport-core/'.length);
      const entry = selected.exports[key];
      if (typeof entry !== 'string' || !entry.startsWith('./')) throw Error('CORE_INCOMPATIBLE: ' + key);
      return {url: pathToFileURL(path.join(selected.packageDirectory, entry)).href, shortCircuit: true};
    }
    return nextResolve(specifier, context);
  }});
  if (process.argv.includes('--core-status')) {
    console.log(JSON.stringify({version: selected.version, packageDirectory: selected.packageDirectory, interface_version: selected.manifest.interface_version}));
  } else {
    process.env.TFLEX_SHARED_CORE_VERSION = selected.version;
    const local = process.env.LOCALAPPDATA || os.tmpdir();
    process.env.TFLEX_ASSISTANT_DATA ||= path.join(local, 'TflexAssistant-DSH');
    process.env.TFLEX_BRIDGE_DATA ||= path.join(local, 'TflexAssistant');
    if (!process.argv.includes('--dsh-vision') && !process.argv.includes('--dsh-compact-passport')) process.argv.push('--dsh-vision');
    process.argv[1] = fileURLToPath(new URL('./engineer-server.mjs', import.meta.url));
    await import('./engineer-server.mjs');
  }
} catch (error) {
  console.error(`${error.code || 'CORE_STARTUP_FAILED'}: ${error.message}`);
  process.exitCode = 78;
}
