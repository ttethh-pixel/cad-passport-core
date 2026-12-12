import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const stockFirstSheetName = 'Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb';

export const stockSubsequentSheetName = 'Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb';
const names = {first:stockFirstSheetName,subsequent:stockSubsequentSheetName};

function stockFrameCandidate(bridgePath,sheetRole) {
  if(!Object.hasOwn(names,sheetRole)) return null;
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
  return {installRoot, file: path.join(installRoot, 'Библиотеки', 'Служебные', 'Форматки', names[sheetRole])};
}

async function nonemptyInstallationFile(candidate) {
  try {
    const [root,file,info]=await Promise.all([
      realpath(candidate.installRoot),realpath(candidate.file),stat(candidate.file)
    ]);
    const relative=path.relative(root,file);
    return info.isFile()&&info.size>0&&relative&&
      !path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`);
  }catch(error){
    if(!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code))throw error;
    return false;
  }
}

/** Discover a stock asset by role; its content and standard conformity remain unverified. */
export async function inspectInstalledFrame(bridgePath,sheetRole){
  const candidate=stockFrameCandidate(bridgePath,sheetRole);
  if(!candidate||!await nonemptyInstallationFile(candidate))return null;
  return {
    path:candidate.file,name:names[sheetRole],sheet_role:sheetRole,
    stated_standard:'ГОСТ 2.104-2006',standard_source:'filename_only',
    template_content_verified:false,standard_conformity:'unverified',status:'draft'
  };
}

/** Resolve only the frame supported by the current native bridge, without asserting conformity. */
export async function resolveStockFrame(bridgePath, {sheet_role = 'first', required_standard = null} = {}) {
  if (sheet_role !== 'first') {
    throw new Error('DRAWING_FRAME_TEMPLATE_UNAVAILABLE: последующий лист доступен только как исследовательский кандидат; документ остаётся черновиком.');
  }
  if (required_standard !== null && required_standard !== 'ГОСТ 2.104-2006') {
    throw new Error('DRAWING_FRAME_TEMPLATE_UNAVAILABLE: требуемая редакция не подтверждена для штатной форматки ГОСТ 2.104-2006; документ остаётся черновиком.');
  }
  const candidate = stockFrameCandidate(bridgePath,sheet_role);
  const override = 'Укажите абсолютный frame_template_path к штатной форматке первого листа.';
  if (!candidate) throw new Error(`DRAWING_FRAME_TEMPLATE_UNAVAILABLE: неизвестен каталог подключённой установки T-FLEX. ${override}`);

  const installed=await inspectInstalledFrame(bridgePath,sheet_role);
  if(installed)return installed;
  throw new Error(`DRAWING_FRAME_TEMPLATE_UNAVAILABLE: штатная форматка недоступна по пути ${candidate.file}. ${override}`);
}

export async function requireStockFrame(bridgePath, options) {
  return (await resolveStockFrame(bridgePath, options)).path;
}
