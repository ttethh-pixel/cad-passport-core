import {verifyVersion} from './installed-core.mjs';

try {
  const selected = verifyVersion(process.argv[2], JSON.parse(process.argv[3]));
  console.log(JSON.stringify(selected));
} catch (error) {
  console.log(JSON.stringify({error: error.code || 'CORE_INTEGRITY', message: error.message}));
  process.exitCode = 2;
}
