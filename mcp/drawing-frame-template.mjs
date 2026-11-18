import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const stockFirstSheetName = 'Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb';

function stockFrameCandidate(bridgePath) {
  if (typeof bridgePath !== 'string' || !path.isAbsolute(bridgePath) || /[\0\r\n]/.test(bridgePath) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(bridgePath))) return null;
  const bridge = path.normalize(bridgePath);
  if (path.basename(bridge).toLowerCase() !== 'tflexassistantbridge.dll') return null;

  // Install.ps1 installs and registers the Program copy and installs the API copy alongside its TFA.
  const directory = path.dirname(bridge);
  const parent = path.dirname(directory);
  const name = path.basename(directory).toLowerCase();
  let installRoot;
  if (name === 'program') installRoot = parent;
  else if (name === 'tflexassistantbridge' && path.basename(parent).toLowerCase() === 'api') installRoot = path.dirname(parent);
  else return null;
  return {installRoot, file: path.join(installRoot, 'Библиотеки', 'Служебные', 'Форматки', stockFirstSheetName)};
}

export async function requireStockFrame(bridgePath) {
  const candidate = stockFrameCandidate(bridgePath);
  const override = 'Укажите абсолютный frame_template_path к штатной форматке первого листа.';
  if (!candidate) throw new Error(`DRAWING_FRAME_TEMPLATE_UNAVAILABLE: неизвестен каталог подключённой установки T-FLEX. ${override}`);

  try {
    const [root, file, info] = await Promise.all([realpath(candidate.installRoot), realpath(candidate.file), stat(candidate.file)]);
    const relative = path.relative(root, file);
    if (info.isFile() && info.size > 0 && relative && !path.isAbsolute(relative) &&
        relative !== '..' && !relative.startsWith(`..${path.sep}`)) return candidate.file;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
  }
  throw new Error(`DRAWING_FRAME_TEMPLATE_UNAVAILABLE: штатная форматка недоступна по пути ${candidate.file}. ${override}`);
}
