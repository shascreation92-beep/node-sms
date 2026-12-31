import { packager } from '@electron/packager';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
const require = createRequire(import.meta.url);
const { version, productName } = require('./app/package.json');
const [out] = await packager({
  dir: 'app', out: 'dist', overwrite: true, platform: 'win32', arch: 'x64', asar: true, name: productName, icon: 'app/assets/icon.ico',
  electronVersion: require('electron/package.json').version,
  win32metadata: { CompanyName: 'Worknode', FileDescription: productName, ProductName: productName },
});
await flipFuses(`${out}/${productName}.exe`, {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
});
execFileSync('makensis', ['-V2', `-DVERSION=${version}`, `-DSOURCE=${out}`, 'installer.nsi'], { stdio: 'inherit' });
