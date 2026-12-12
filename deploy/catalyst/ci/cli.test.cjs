const { test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTarget, requireDeployment, readArchiveEntry } = require('./cli.cjs');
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

test('pinned CLI validates the architecture from an OCI archive with the patched tar reader', async (t) => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const { tmpdir } = require('node:os');
  const { createHash } = require('node:crypto');
  const { create } = require('tar');
  const { validateAppSail } = require('zcatalyst-cli/lib/appsail-utils');
  const container = require('zcatalyst-cli/lib/util_modules/container');
  const image = require('@zcatalyst/container-plugin/out/endpoints/image');
  t.mock.method(container, 'isSocketAccessible', async () => true);
  t.mock.method(image, 'getTarEntry', readArchiveEntry);
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'catalyst-oci-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'blobs', 'sha256'), { recursive: true });

  async function addBlob(value) {
    const bytes = JSON.stringify(value);
    const hash = createHash('sha256').update(bytes).digest('hex');
    await fs.writeFile(path.join(dir, 'blobs', 'sha256', hash), bytes);
    return { digest: 'sha256:' + hash };
  }

  for (const architecture of ['amd64', 'arm64']) {
    const config = await addBlob({ os: 'linux', architecture });
    const manifest = await addBlob({ schemaVersion: 2, config, layers: [] });
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ schemaVersion: 2, manifests: [manifest] }));
    const archive = path.join(dir, architecture + '.tar');
    await create({ cwd: dir, file: archive }, ['index.json', 'blobs']);
    const target = { runtime: 'custom', source: 'docker-archive://' + archive, validity: { valid: true } };
    const [validation] = validateAppSail([target], false);
    const [checked] = await validation;
    assert.equal(checked.validity.valid, architecture === 'amd64', checked.validity.reason);
    if (architecture === 'arm64') assert.match(checked.validity.reason, /amd64/i);
  }
});
