/* global process, __dirname */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join, isAbsolute } = require('node:path');
const {
  prepareInstallerTools,
} = require('./tooling/windows-installer-tools.ts');

const identity =
  process.env.ARIADNE_INSTALLER_IDENTITY ?? 'AriadneDesktopDevelopment';
const version = process.env.ARIADNE_INSTALLER_VERSION ?? '0.0.0';
const outDir = process.env.ARIADNE_INSTALLER_OUTPUT;
const installerTools = join(
  outDir ?? join(__dirname, 'out'),
  'installer-tools',
);
// AriadneDevelopment is reserved for controller state, never an install root.
if (
  !/^(AriadneDesktopDevelopment|AriadneInstallerProof[a-f0-9]{12})$/.test(
    identity,
  )
)
  throw new Error('Invalid installer identity');
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('Invalid installer version');
if (outDir && !isAbsolute(outDir))
  throw new Error('Installer output must be absolute');
const nativeRelative = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
const hash = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

module.exports = {
  ...(outDir ? { outDir } : {}),
  packagerConfig: {
    name: identity,
    executableName: identity,
    appVersion: version,
    appBundleId: 'be.thomasmuys.ariadne',
    asar: { unpack: '**/*.node' },
    // npm ci leaves the integrity-locked Node-API prebuild intact. No rebuild.
    prune: true,
    ignore: (path) => {
      if (!path) return false;
      const normalized = path.replaceAll('\\', '/');
      return !/^\/(package\.json$|dist(?:\/|$)|fixtures(?:$|\/native-sqlite(?:\/|$))|node_modules(?:$|\/(?:better-sqlite3|drizzle-orm|node-addon-api|zod)(?:\/|$)))/.test(
        normalized,
      );
    },
  },
  rebuildConfig: { onlyModules: [] },
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: identity,
        authors: 'Thomas Muys',
        description: 'A local desktop knowledge and project workspace',
        setupExe: `${identity}-${version}-Setup.exe`,
        noMsi: true,
        vendorDirectory: installerTools,
      },
    },
  ],
  hooks: {
    readPackageJson: (_config, manifest) => ({
      ...manifest,
      name: identity,
      productName: identity,
      version,
    }),
    preMake: async () => {
      await prepareInstallerTools(
        join(__dirname, 'node_modules/electron-winstaller/vendor'),
        installerTools,
      );
    },
    postPackage: async (_config, { outputPaths }) => {
      const expected = hash(join(__dirname, nativeRelative));
      for (const output of outputPaths) {
        assert.equal(
          hash(join(output, 'resources/app.asar.unpacked', nativeRelative)),
          expected,
          'Packaged native dependency must match the locked Node-API prebuild',
        );
      }
    },
  },
};
