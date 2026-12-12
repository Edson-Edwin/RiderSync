// Compatibility adapter for the pinned CLI: standalone custom-runtime uploads
// otherwise reset memory to 2048 MB. The configured-target path hardcodes
// catalyst_auth=true, which intercepts RiderSync JWT requests with Zoho login.
function configureTarget(target) {
  if (target.runtime !== 'custom' || target.name !== 'ridersync-gps' ||
      !target.source.startsWith('docker-archive://')) {
    throw new Error('Only the ridersync-gps Docker archive is supported');
  }
  target.config.memory = 512;
  // RiderSync validates its own JWTs and ride membership on every GPS request.
  target.config.catalyst_auth = false;
  return target;
}
function requireDeployment(targets) {
  if (targets.length !== 1 || targets[0].name !== 'ridersync-gps' ||
      !targets[0].url || !targets[0].url.startsWith('https://')) {
    throw new Error('Catalyst did not report a successful GPS upload');
  }
  return targets;
}
// The vendor plugin expects tar 7 entries to be Node streams. AppSail reads
// individual OCI metadata files during validation. Keep its validation and
// provide the same Node stream using the patched tar reader.
async function readArchiveEntry(archive, name) {
  const { createReadStream } = require('node:fs');
  const { Readable } = require('node:stream');
  const { entries } = require('tar');
  const input = createReadStream(archive);
  try {
    for await (const entry of entries(input)) {
      if (entry.path === name) return Readable.from([Buffer.from(await entry.bytes())]);
    }
  } finally {
    input.destroy();
  }
}
module.exports = { configureTarget, requireDeployment, readArchiveEntry };

if (require.main === module) {
  const pkg = require('zcatalyst-cli/package.json');
  if (pkg.version !== '1.28.0') throw new Error('Review the adapter before upgrading Catalyst CLI');
  require('zcatalyst-cli/lib/runtime-store').default.set('cli.package', pkg);
  require('@zcatalyst/container-plugin/out/endpoints/image').getTarEntry = readArchiveEntry;
  const utils = require('zcatalyst-cli/lib/deploy/features/appsail/utils');
  const original = utils.getStandAloneTarget;
  utils.getStandAloneTarget = async (...args) => configureTarget(await original(...args));
  const originalLogger = utils.urlLogger;
  // The CLI can return exit code zero after deploying no targets. Fail closed.
  utils.urlLogger = (...args) => requireDeployment(originalLogger(...args));
  require('zcatalyst-cli/lib/bin/catalyst');
}
