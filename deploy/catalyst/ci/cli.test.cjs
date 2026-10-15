const { test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTarget, requireDeployment } = require('./cli.cjs');
const pkg = require('zcatalyst-cli/package.json');
require('zcatalyst-cli/lib/runtime-store').default.set('cli.package', pkg);
const runtime = require('zcatalyst-cli/lib/runtime-store').default;
const options = require('zcatalyst-cli/lib/util_modules/option');
const utils = require('zcatalyst-cli/lib/deploy/features/appsail/utils');

test('pinned CLI target adapter sets 512 MB and selects RiderSync authentication without embedding secrets', async () => {
  assert.equal(pkg.version, '1.28.0');
  runtime.set('project.id', '123');
  runtime.set('cwd', '/tmp');
  const previous = options.getOptionValue;
  options.getOptionValue = (key, fallback) => ({name:'ridersync-gps', source:'docker-archive://gps.tar', port:'9000'}[key] ?? fallback);
  try {
    const target = configureTarget(await utils.getStandAloneTarget());
    assert.equal(target.config.memory, 512);
    assert.equal(target.config.port.http, 9000);
    assert.equal(target.source, 'docker-archive:///tmp/gps.tar');
    assert.equal(target.config.catalyst_auth, false);
    assert.equal(Object.hasOwn(target.config, 'env_variables'), false);
  } finally { options.getOptionValue = previous; }
});

test('refuses other services and managed runtimes', () => {
  for (const target of [
    {name:'other', runtime:'custom', source:'docker-archive://gps.tar'},
    {name:'ridersync-gps', runtime:'catalyst', source:'.'},
    {name:'ridersync-gps', runtime:'custom', source:'docker://gps'}
  ]) assert.throws(() => configureTarget(target));
});


test('zero deployments cannot be reported as successful', () => {
  assert.throws(() => requireDeployment([]));
  assert.throws(() => requireDeployment([{name:'ridersync-gps', url:'Unknown'}]));
  assert.equal(requireDeployment([{name:'ridersync-gps', url:'https://gps.example'}]).length, 1);
});

test('pinned CLI sends 512 MB and port with RiderSync auth and without runtime secrets', async () => {
  const API = require('zcatalyst-cli/lib/internal/api').default;
  const AppSail = require('zcatalyst-cli/lib/endpoints/lib/appsail').default;
  const previous = API.prototype.put;
  let captured;
  API.prototype.put = async (path, options) => {
    captured = options.formData;
    return {body:{data:{name:'ridersync-gps'}}};
  };
  try {
    await new AppSail('123', {}).customAppSailCallback(configureTarget({
      runtime:'custom', name:'ridersync-gps', source:'docker-archive://gps.tar',
      config:{port:{http:9000}}
    }), 'archive-id');
    assert.equal(captured.memory, 512);
    assert.deepEqual(JSON.parse(captured.configuration), {catalyst_auth:false, port:9000});
    assert.equal(captured.platform, 'custom_runtime');
  } finally { API.prototype.put = previous; }
});
