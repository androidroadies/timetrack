const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async function signMacForLocalUse(context) {
  if (context.electronPlatformName !== 'darwin' || process.env.SKYTRACK_ADHOC_SIGN !== '1') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
};
