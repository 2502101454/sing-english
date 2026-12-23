import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  initializeEnvironment, checkSourceVersion, finalizeImageEnvironment,
  verifyImageEnvironment, parseEnvironmentOptions,
} from './environment.js';

export const FINCH_ARTIFACTS = Object.freeze({
  runtime: 'Finch',
  image: 'sing-english:finch-local',
  archive: 'finch-image.tar',
  metadata: 'finch-environment.json',
  checksum: 'finch-image.sha256',
  format: 'sing-english-finch-environment',
});

export const finalizeFinchEnvironment = (directory, identity) =>
  finalizeImageEnvironment(directory, identity, FINCH_ARTIFACTS);

export const verifyFinchEnvironment = (directory, identity, options = {}) =>
  verifyImageEnvironment(directory, identity, { ...options, artifacts: FINCH_ARTIFACTS });

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const { options, positional, installed } = parseEnvironmentOptions(args);
    if (command === 'init' && positional.length <= 1 && !Object.keys(options).length && !installed) {
      const result = await initializeEnvironment(positional[0]);
      console.log(`Local Finch data initialized. Schema ${result.schemaVersion}; ${result.chapters} chapters preserved.`);
    } else if (command === 'check-source' && positional.length === 1 && !Object.keys(options).length && !installed) {
      const result = await checkSourceVersion(positional[0]);
      console.log(`Application source matches the local Finch image. ${result.files} files checked.`);
    } else if (command === 'finalize' && positional.length === 1 && !installed) {
      const result = await finalizeFinchEnvironment(positional[0], options);
      console.log(`Local Finch environment finalized. ${result.files} files verified. Nothing was uploaded.`);
    } else if (command === 'verify-finch' && positional.length <= 1) {
      const result = await verifyFinchEnvironment(positional[0] ?? fileURLToPath(new URL('../', import.meta.url)), options, { installed });
      console.log(installed
        ? `Local Finch image verified. Linux/${result.image.architecture}; installed user data preserved.`
        : `Local Finch environment verified. Linux/${result.image.architecture}; ${result.files} files intact.`);
    } else throw new Error('Usage: node scripts/finch-environment.js init [data-directory] | check-source directory | finalize directory --image-id ID --image-os linux --image-arch ARCH | verify-finch [directory] [--installed] [--image-id ID --image-os linux --image-arch ARCH]');
  } catch (error) {
    console.error(`Finch environment operation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
