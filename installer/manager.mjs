import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {activePointer, compatible, coreRoot, digest, failure, interfaceVersion, requirements, resolveActiveCore, verifyVersion, versionPattern} from './installed-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const json = value => JSON.stringify(value, null, 2) + '\n';

function atomic(file, content) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, content, {flag: 'wx'});
    fs.renameSync(temp, file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function readPointer(root) {
  try { return activePointer(root); }
  catch (error) { if (error.code === 'CORE_NOT_INSTALLED') return null; throw error; }
}

function consumerRequirements(root) {
  // Both supported bridges are checked even before their first installation.
  const all = [{...requirements, id: 'tflex-dsh'}, {...requirements, id: 'kompas-dsh'}];
  const folder = path.join(root, 'consumers');
  if (!fs.existsSync(folder)) return all;
  for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.json'))) {
    const value = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    if (!validConsumer(value) || file !== value.id + '.json')
      throw failure('CORE_CONSUMER_INVALID', 'Повреждён контракт потребителя: ' + file);
    all.push(value);
  }
  return all;
}

function validConsumer(value) {
  return value.schema === 1 && /^(tflex|kompas)-dsh-[0-9]+\.[0-9]+\.[0-9]+$/.test(value.id || '') &&
    Number.isSafeInteger(value.interface_version) && Array.isArray(value.capabilities) &&
    value.capabilities.every(name => typeof name === 'string' && name.length > 0) &&
    versionPattern.test(value.minimum_version) && versionPattern.test(value.maximum_exclusive);
}

function checkConsumers(root, verified) {
  for (const required of consumerRequirements(root)) {
    try { compatible(verified.manifest, required); }
    catch (error) { throw failure(error.code || 'CORE_INCOMPATIBLE', `${required.id}: ${error.message}`); }
  }
}

export function writeCard(root, verified, issue = null) {
  const folder = path.join(root, 'plugins', 'cad-passport-core');
  fs.mkdirSync(path.join(folder, 'locale'), {recursive: true});
  const version = verified?.version || '0.0.0';
  const title = verified ? `CAD Passport Core (${version})` : 'CAD Passport Core (недоступен)';
  const description = verified ? 'Установленное общее ядро паспортов T-FLEX и КОМПАС. Карточка управления и информации.' :
    'Общее ядро недоступно: ' + (issue || 'активная версия не определена');
  const files = {
    'package.json': json({name: '@local/cad-passport-core', version, private: true, type: 'module', description, icon: './icon.svg',
      exports: {'./locale/*.json': './locale/*.json', './icon': './icon.svg'}, files: ['cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md'],
      dsh: {bundle: {patch: './cordis.patch.yml'}}}),
    'locale/ru.json': json({meta: {title, description}}),
    'locale/en.json': json({meta: {title: verified ? title : 'CAD Passport Core (unavailable)', description: verified ? 'Installed shared passport core. Information only.' : description}}),
    'cordis.patch.yml': '[]\n',
    'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#17384b"/><path d="M32 31h63v66H32z" fill="none" stroke="#f0f6fa" stroke-width="7"/><path d="M45 51h39M45 66h39M45 81h25" stroke="#6de0bc" stroke-width="6" stroke-linecap="round"/></svg>\n',
    'README.md': 'Карточка общей установки. Обновление версии через CAD Passport Core Setup. Локальный bundle не регистрирует MCP-мост. При смене версии обновите список Plugins в DSH.\n',
  };
  for (const [name, content] of Object.entries(files)) atomic(path.join(folder, name), content);
  return folder;
}

function status(root) {
  try {
    const verified = resolveActiveCore(root);
    checkConsumers(root, verified);
    return {ok: true, version: verified.version, interface_version: verified.manifest.interface_version,
      previous: activePointer(root).previous?.version || null, plugin: writeCard(root, verified), root};
  } catch (error) {
    return {ok: false, code: error.code || 'CORE_STATUS_FAILED', message: error.message, plugin: writeCard(root, null, error.message), root};
  }
}

function switchVersion(root, reference) {
  const next = verifyVersion(root, reference);
  checkConsumers(root, next);
  const before = readPointer(root);
  if (before?.active.version === reference.version && before.active.manifest_sha256 === reference.manifest_sha256) return status(root);
  // A crash before updating the informational card must leave it unavailable,
  // not advertising a version that may already have changed.
  writeCard(root, null, 'Переключение активной версии.');
  const pointer = {schema: 1, interface_version: interfaceVersion, active: reference, previous: before?.active || null};
  try { atomic(path.join(root, 'active.json'), json(pointer)); }
  catch (error) { status(root); throw error; }
  return status(root);
}

function referenceFor(root, version) {
  if (!versionPattern.test(version || '')) throw failure('CORE_VERSION_INVALID', 'Нужен номер версии x.y.z.');
  const receipt = JSON.parse(fs.readFileSync(path.join(root, 'receipts', version + '.json'), 'utf8'));
  if (receipt.version !== version) throw failure('CORE_POINTER_INVALID', 'Квитанция установки относится к другой версии.');
  return receipt;
}

function install(root, payload) {
  const bytes = fs.readFileSync(path.join(payload, 'manifest.json'));
  const manifest = JSON.parse(bytes);
  if (!versionPattern.test(manifest.version)) throw failure('CORE_VERSION_INVALID', 'Недопустимый номер устанавливаемого пакета.');
  if (manifest.test_only === true && process.env.CAD_PASSPORT_CORE_TEST !== '1')
    throw failure('CORE_TEST_ONLY', 'Лабораторный пакет запрещён вне тестового профиля.');
  const reference = {version: manifest.version, manifest_sha256: digest(bytes)};
  const existing = path.join(root, 'versions', manifest.version);
  if (!fs.existsSync(existing)) {
    const stage = path.join(root, '.stage-' + randomUUID());
    const folder = path.join(stage, 'versions', manifest.version);
    fs.mkdirSync(path.dirname(folder), {recursive: true});
    try {
      fs.cpSync(payload, folder, {recursive: true, errorOnExist: true, force: false});
      const verified = verifyVersion(stage, reference);
      checkConsumers(root, verified);
      fs.mkdirSync(path.dirname(existing), {recursive: true});
      fs.renameSync(folder, existing);
    } finally {
      if (fs.existsSync(stage) && path.dirname(fs.realpathSync(stage)) === fs.realpathSync(root) && path.basename(stage).startsWith('.stage-'))
        fs.rmSync(stage, {recursive: true, force: true});
    }
  }
  // An existing immutable version is accepted only if the embedded payload is identical.
  const verified = verifyVersion(root, reference);
  checkConsumers(root, verified);
  const receipts = path.join(root, 'receipts');
  fs.mkdirSync(receipts, {recursive: true});
  const receiptFile = path.join(receipts, manifest.version + '.json');
  if (fs.existsSync(receiptFile) && referenceFor(root, manifest.version).manifest_sha256 !== reference.manifest_sha256)
    throw failure('CORE_INTEGRITY', 'Версия уже установлена из другого пакета.');
  atomic(receiptFile, json(reference));
  return switchVersion(root, reference);
}

function withLock(root, action) {
  fs.mkdirSync(root, {recursive: true});
  const lock = path.join(root, '.installer-lock');
  try { fs.mkdirSync(lock); } catch (error) {
    if (error.code === 'EEXIST') throw failure('CORE_INSTALL_BUSY', 'Установка уже выполняется либо прервана. Проверьте отсутствие процесса установщика перед удалением .installer-lock.');
    throw error;
  }
  try { return action(); } finally { fs.rmdirSync(lock); }
}

function registerCard(root, profile, pnpm) {
  if (!profile || !pnpm) throw failure('CORE_PROFILE_REQUIRED', 'Укажите --profile и --pnpm (штатный pnpm.cjs DeepSeek Harness).');
  profile = fs.realpathSync(profile);
  pnpm = fs.realpathSync(pnpm);
  const managerMetadata = JSON.parse(fs.readFileSync(path.join(path.dirname(pnpm), '..', 'package.json'), 'utf8'));
  if (path.basename(pnpm) !== 'pnpm.cjs' || managerMetadata.name !== 'pnpm') throw failure('CORE_PROFILE_INVALID', 'Нужен штатный pnpm.cjs.');
  const name = '@local/cad-passport-core';
  const target = path.join(profile, 'package.json');
  const old = fs.readFileSync(target);
  const manifest = JSON.parse(old);
  if (!manifest.private || !manifest.dsh?.profile || !Array.isArray(manifest.dsh.profile.bundles))
    throw failure('CORE_PROFILE_INVALID', 'Нужен существующий отдельный профиль DSH с dsh.profile.bundles.');
  const card = status(root);
  if (!card.ok) throw failure(card.code, card.message);
  const desired = 'link:' + card.plugin.replaceAll('\\', '/');
  if (manifest.dependencies?.[name] && manifest.dependencies[name] !== desired)
    throw failure('CORE_PROFILE_CONFLICT', 'В профиле уже есть другая регистрация CAD Passport Core.');
  const lockFile = path.join(profile, 'pnpm-lock.yaml');
  const oldLock = fs.existsSync(lockFile) ? fs.readFileSync(lockFile) : null;
  const backup = path.join(root, 'profile-backups', randomUUID());
  fs.mkdirSync(backup, {recursive:true});
  fs.writeFileSync(path.join(backup, 'package.json'), old);
  if (oldLock) fs.writeFileSync(path.join(backup, 'pnpm-lock.yaml'), oldLock);
  manifest.dependencies = {...manifest.dependencies, [name]: desired};
  if (!manifest.dsh.profile.bundles.includes(name)) manifest.dsh.profile.bundles.push(name);
  atomic(target, json(manifest));
  const invoke = frozen => spawnSync(process.execPath,[pnpm,'install','--offline','--ignore-scripts',frozen?'--frozen-lockfile':'--no-frozen-lockfile'],
    {cwd:profile,encoding:'utf8',windowsHide:true,timeout:60000,env:{...process.env,CI:'true'}});
  try {
    const child = invoke(false);
    if (child.error || child.status !== 0) throw Error(child.stderr || child.stdout || child.error?.message || 'pnpm failed');
    const actual = fs.realpathSync(path.join(profile,'node_modules','@local','cad-passport-core'));
    if (actual.toLowerCase() !== fs.realpathSync(card.plugin).toLowerCase()) throw Error('Профиль не связал постоянный каталог карточки.');
  } catch (error) {
    atomic(target, old);
    if (oldLock) atomic(lockFile, oldLock);
    else if (fs.existsSync(lockFile)) fs.unlinkSync(lockFile);
    const recovery = invoke(!!oldLock);
    throw failure('CORE_PROFILE_REGISTRATION_FAILED', `Манифест профиля восстановлен. pnpm откат: ${recovery.status===0?'успешен':'не подтверждён'}. ${error.message}`);
  }
  return {ok:true,profile,plugin:card.plugin,version:card.version,backup};
}

function main() {
  const [command = 'install', ...args] = process.argv.slice(2);
  const get = key => { const i = args.indexOf(key); return i === -1 ? undefined : args[i + 1]; };
  const root = get('--root') ? path.resolve(get('--root')) : coreRoot();
  return withLock(root, () => {
    if (command === 'status') return status(root);
    if (command === 'install') return install(root, path.join(here, 'payload'));
    if (command === 'activate') return switchVersion(root, referenceFor(root, get('--version')));
    if (command === 'rollback') {
      const pointer = readPointer(root);
      if (!pointer?.previous) throw failure('CORE_ROLLBACK_UNAVAILABLE', 'Предыдущая версия отсутствует.');
      return switchVersion(root, pointer.previous);
    }
    if (command === 'register-consumer') {
      const consumer = JSON.parse(fs.readFileSync(get('--descriptor'), 'utf8'));
      if (!validConsumer(consumer)) throw failure('CORE_CONSUMER_INVALID', 'Некорректный контракт установленного моста.');
      const pointer = readPointer(root);
      if (pointer) compatible(verifyVersion(root, pointer.active).manifest, consumer);
      const folder = path.join(root, 'consumers');
      fs.mkdirSync(folder, {recursive: true});
      const file = path.join(folder, consumer.id + '.json');
      if (fs.existsSync(file) && json(JSON.parse(fs.readFileSync(file, 'utf8'))) !== json(consumer))
        throw failure('CORE_CONSUMER_INVALID', 'Контракт этой версии моста уже зарегистрирован с другими требованиями.');
      atomic(file, json(consumer));
      return {ok:true, consumer:consumer.id, registered:true, active:pointer?.active.version || null};
    }
    if (command === 'register-card') return registerCard(root,get('--profile'),get('--pnpm'));
    throw failure('CORE_COMMAND_INVALID', 'Команды: install, status, activate --version x.y.z, rollback, register-consumer --descriptor path, register-card --profile path --pnpm path.');
  });
}

try {
  const result = main();
  console.log(json(result));
  if (!result.ok) process.exitCode = 2;
} catch (error) {
  console.error(json({ok: false, code: error.code || 'CORE_SETUP_FAILED', message: error.message}));
  process.exitCode = 2;
}
