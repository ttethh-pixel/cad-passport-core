import {createHash} from 'node:crypto';
import {readFileSync, realpathSync, statSync} from 'node:fs';
import path from 'node:path';

export const interfaceVersion = 1;
export const capabilities = Object.freeze(['scope', 'geometry', 'observations', 'preparation', 'exterior-support', 'source-reconciliation']);
export const requirements = Object.freeze({interface_version: 1, minimum_version: '0.4.0', maximum_exclusive: '0.5.0', capabilities});
export const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function coreRoot(env = process.env) {
  const root = env.CAD_PASSPORT_CORE_HOME || (env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'CadPassportCore'));
  if (!root || !path.isAbsolute(root)) throw failure('CORE_ROOT_REQUIRED', 'Не определён абсолютный каталог общего ядра.');
  return path.resolve(root);
}

export function failure(code, message) { return Object.assign(new Error(message), {code}); }

function compareVersion(a, b) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) throw failure('CORE_VERSION_INVALID', 'Некорректная версия общего ядра.');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]);
  return 0;
}

export function compatible(manifest, required = requirements) {
  if (manifest.interface_version !== required.interface_version ||
        compareVersion(manifest.version, required.minimum_version) < 0 ||
        compareVersion(manifest.version, required.maximum_exclusive) >= 0 ||
        !Array.isArray(manifest.capabilities) || !required.capabilities.every(item => manifest.capabilities.includes(item))) {
    throw failure('CORE_INCOMPATIBLE', `Core ${manifest.version} несовместим с требуемым интерфейсом или возможностями.`);
  }
}

function inside(directory, filename) {
  const target = path.resolve(directory, filename);
  if (!filename || path.isAbsolute(filename) || filename.includes('\\') || filename.split('/').some(p => !p || p === '.' || p === '..'))
    throw failure('CORE_MANIFEST_INVALID', 'Недопустимый путь в манифесте ядра.');
  const relative = path.relative(directory, target);
  if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw failure('CORE_MANIFEST_INVALID', 'Файл вне каталога ядра.');
  return target;
}

function regularFile(directory, file) {
  const target = inside(directory, file);
  if (realpathSync(target).toLowerCase() !== target.toLowerCase() || !statSync(target).isFile())
    throw failure('CORE_INTEGRITY', 'Файл ядра заменён ссылкой или недоступен: ' + file);
  return target;
}

export function verifyVersion(root, reference, required = requirements) {
  if (!reference || typeof reference.version !== 'string' || !versionPattern.test(reference.version) ||
      !/^[a-f0-9]{64}$/.test(reference.manifest_sha256 || '')) throw failure('CORE_POINTER_INVALID', 'Указатель версии ядра повреждён.');
  try {
    const directory = path.join(realpathSync(root), 'versions', reference.version);
    if (realpathSync(directory).toLowerCase() !== directory.toLowerCase()) throw failure('CORE_INTEGRITY', 'Каталог версии заменён ссылкой.');
    const bytes = readFileSync(regularFile(directory, 'manifest.json'));
    if (digest(bytes) !== reference.manifest_sha256) throw failure('CORE_INTEGRITY', 'Контрольная сумма манифеста не совпадает.');
    const manifest = JSON.parse(bytes);
    if (manifest.schema !== 1 || manifest.version !== reference.version || !manifest.files || typeof manifest.files !== 'object')
      throw failure('CORE_MANIFEST_INVALID', 'Манифест версии ядра повреждён.');
    compatible(manifest, required);
    const requiredFiles = ['package/package.json', 'package/index.js', 'runtime/node.exe', 'runtime/LICENSE'];
    for (const name of requiredFiles) if (!Object.hasOwn(manifest.files, name)) throw failure('CORE_INTEGRITY', 'В манифесте отсутствует ' + name);
    for (const [name, expected] of Object.entries(manifest.files)) {
      if (!/^[a-f0-9]{64}$/.test(expected) || digest(readFileSync(regularFile(directory, name))) !== expected)
        throw failure('CORE_INTEGRITY', 'Контрольная сумма файла не совпадает: ' + name);
    }
    const packageDirectory = path.join(directory, 'package');
    const metadata = JSON.parse(readFileSync(path.join(packageDirectory, 'package.json')));
    if (metadata.name !== 'cad-passport-core' || metadata.version !== manifest.version || metadata.type !== 'module')
      throw failure('CORE_MANIFEST_INVALID', 'Метаданные пакета не совпадают с манифестом.');
    for (const name of required.capabilities) {
      const entry = metadata.exports?.['./' + (name === 'scope' ? 'v1' : name)];
      if (!entry?.startsWith('./') || !Object.hasOwn(manifest.files, 'package/' + entry.slice(2)))
        throw failure('CORE_INCOMPATIBLE', 'Отсутствует экспорт ' + name);
    }
    return {version: manifest.version, reference, manifest, directory, packageDirectory, node: path.join(directory, 'runtime', 'node.exe'), exports: metadata.exports};
  } catch (error) {
    if (error.code?.startsWith('CORE_')) throw error;
    throw failure('CORE_INTEGRITY', 'Невозможно проверить установленное ядро: ' + error.message);
  }
}

export function activePointer(root) {
  try {
    const value = JSON.parse(readFileSync(path.join(root, 'active.json'), 'utf8'));
    if (value.schema !== 1 || value.interface_version !== interfaceVersion || !value.active) throw failure('CORE_POINTER_INVALID', 'Неизвестный интерфейс указателя.');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') throw failure('CORE_NOT_INSTALLED', 'Установите CAD Passport Core. Активная версия не найдена.');
    if (error.code?.startsWith('CORE_')) throw error;
    throw failure('CORE_POINTER_INVALID', 'Не удалось прочитать active.json: ' + error.message);
  }
}

export function resolveActiveCore(root = coreRoot(), required = requirements) {
  const pointer = activePointer(root);
  return verifyVersion(root, pointer.active, required);
}
