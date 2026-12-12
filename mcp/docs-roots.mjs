import path from 'node:path';

// Kept independent of CAD transport: documentation reads never establish a session.
export function createDocsRootResolver({packageRoot, env = process.env, paths = path} = {}) {
  let learnedProgram = null;
  let discovery = 'not_connected';
  const clean = value => {
    if (typeof value !== 'string' || !value.trim() || /[\0\r\n]/.test(value)) return null;
    try {
      const root = value.trim();
      // Reject Windows drive-relative paths; their meaning depends on hidden cwd state.
      if (/^[a-z]:(?:$|[^\\/])/i.test(root)) return null;
      if (paths === path.win32 && /[<>"|?*]/.test(root)) return null;
      return paths.resolve(packageRoot, root);
    } catch { return null; }
  };
  const entries = (values, source) => values.map(clean).filter(Boolean).map(root => ({root, source}));
  function resolve(override) {
    if (Array.isArray(override) && override.length) {
      return {roots: entries(override, 'caller').map(x => x.root), provenance: entries(override, 'caller'), discovery};
    }
    const explicit = typeof env.TFLEX_DOCS_ROOTS === 'string'
      ? entries(env.TFLEX_DOCS_ROOTS.split(paths.delimiter), 'TFLEX_DOCS_ROOTS') : [];
    if (explicit.length) return {roots: explicit.map(x => x.root), provenance: explicit, discovery};
    const roots = [];
    const exe = clean(env.TFLEX_EXE_PATH);
    const install = clean(env.TFLEX_ROOT);
    const api = clean(env.TFLEX_API_ROOT);
    if (exe) {
      const program = paths.dirname(exe);
      roots.push({root: program, source: 'TFLEX_EXE_PATH'}, {root: paths.resolve(program, '..', 'API'), source: 'TFLEX_EXE_PATH'});
    }
    if (install) roots.push(...entries([paths.join(install, 'Program'), paths.join(install, 'API')], 'TFLEX_ROOT'));
    if (api) roots.push({root: api, source: 'TFLEX_API_ROOT'});
    if (learnedProgram) roots.push(...entries([learnedProgram, paths.resolve(learnedProgram, '..', 'API')], 'authenticated_connect'));
    roots.push({root: paths.resolve(packageRoot), source: 'package'});
    const provenance = roots.filter((item, index) => roots.findIndex(x => x.root.toLowerCase() === item.root.toLowerCase()) === index);
    return {roots: provenance.map(x => x.root), provenance, discovery};
  }
  function configureFromConnect(response) {
    // Call only after a successful authenticated connect. Every such connect resets discovery.
    learnedProgram = null;
    discovery = 'bridge_program_unavailable';
    try {
      const raw = response?.versions?.bridge_loaded_path;
      if (typeof raw !== 'string' || !paths.isAbsolute(raw)) return resolve();
      const bridge = clean(raw);
      if (bridge && paths.extname(bridge).toLowerCase() === '.dll' && paths.basename(paths.dirname(bridge)).toLowerCase() === 'program') {
        learnedProgram = paths.dirname(bridge);
        discovery = 'bridge_program';
      }
    } catch { /* Metadata must never prevent a native connection. */ }
    return resolve();
  }
  return {resolve, configureFromConnect};
}
