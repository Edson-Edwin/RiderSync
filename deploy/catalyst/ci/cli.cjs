// Compatibility adapter for the pinned CLI: standalone custom-runtime uploads
// otherwise reset memory to 2048 MB. Do not use the configured-target path:
// CLI 1.28.0 hardcodes catalyst_auth=true there, overriding RiderSync JWT auth.
function configureTarget(target) {
  if (target.runtime !== 'custom' || target.name !== 'ridersync-gps' ||
      !target.source.startsWith('docker-archive://')) {
    throw new Error('Only the ridersync-gps Docker archive is supported');
  }
  target.config.memory = 512;
  // Omit catalyst_auth so a redeploy preserves the console authentication setting.
  delete target.config.catalyst_auth;
  return target;
}
function requireDeployment(targets) {
  if (targets.length !== 1 || targets[0].name !== 'ridersync-gps' ||
      !targets[0].url || !targets[0].url.startsWith('https://')) {
    throw new Error('Catalyst did not report a successful GPS upload');
  }
  return targets;
}
module.exports = { configureTarget, requireDeployment };

if (require.main === module) {
  const pkg = require('zcatalyst-cli/package.json');
  if (pkg.version !== '1.28.0') throw new Error('Review the adapter before upgrading Catalyst CLI');
  require('zcatalyst-cli/lib/runtime-store').default.set('cli.package', pkg);
  const utils = require('zcatalyst-cli/lib/deploy/features/appsail/utils');
  const original = utils.getStandAloneTarget;
  utils.getStandAloneTarget = async (...args) => configureTarget(await original(...args));
  const originalLogger = utils.urlLogger;
  // The CLI can return exit code zero after deploying no targets. Fail closed.
  utils.urlLogger = (...args) => requireDeployment(originalLogger(...args));
  require('zcatalyst-cli/lib/bin/catalyst');
}
