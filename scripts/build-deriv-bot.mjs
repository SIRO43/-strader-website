import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const UPSTREAM_COMMIT = 'da24196175b5a11088d8b982dd4abe83a13a198c';
const CLIENT_ID = process.env.CLIENT_ID || process.env.STRADER_DERIV_CLIENT_ID || '353mT3gbscRELUZoEIEtE';
const HOSTNAME = process.env.STRADER_HOSTNAME || 'strader-website.ryansiro0.workers.dev';
function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed with exit code ' + result.status);
}
async function replaceOnce(root, file, from, to) {
  const full = path.join(root, file);
  let content = await fs.readFile(full, 'utf8');
  if (!content.includes(from)) throw new Error('Expected upstream text not found in ' + file + '; refusing an unsafe patch.');
  content = content.replace(from, to);
  await fs.writeFile(full, content);
}
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'strader-official-bot-'));
try {
  run('git', ['clone', '--depth', '1', 'https://github.com/deriv-com/trading-bot-template.git', temp], ROOT);
  const current = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: temp, encoding: 'utf8' }).stdout.trim();
  if (current !== UPSTREAM_COMMIT) {
    run('git', ['fetch', '--depth', '1', 'origin', UPSTREAM_COMMIT], temp);
    run('git', ['checkout', '--detach', UPSTREAM_COMMIT], temp);
  }

  const brandPath = path.join(temp, 'brand.config.json');
  const brand = JSON.parse(await fs.readFile(brandPath, 'utf8'));
  brand.brand_name = 'STRADER';
  brand.brand_domain = HOSTNAME;
  brand.domain_name = 'STRADER';
  brand.brand_hostname = { staging: 'staging.' + HOSTNAME, production: HOSTNAME };
  brand.colors.primary = '#00d084';
  brand.colors.secondary = '#07111f';
  brand.colors.tertiary = '#d6ad55';
  brand.colors.black = '#07111f';
  brand.colors.white = '#f5f8fc';
  brand.platform.name = 'STRADER';
  brand.platform.hostname.production.com = HOSTNAME;
  brand.platform.logo.alt_text = 'STRADER';
  brand.platform.logo.text = 'STRADER';
  brand.platform.logo.link_url = '/bot/';
  await fs.writeFile(brandPath, JSON.stringify(brand, null, 4) + '\n');

  const tick = String.fromCharCode(96);
  const oldRedirect = 'const redirectUrl = ' + tick + '$' + '{protocol}//' + '$' + '{host}' + tick + ';';
  const newRedirect = 'const redirectUrl = ' + tick + '$' + '{protocol}//' + '$' + '{host}/bot/' + tick + ';';
  await replaceOnce(temp, 'src/components/shared/utils/config/config.ts', oldRedirect, newRedirect);
  await replaceOnce(temp, 'src/services/oauth-token-exchange.service.ts', oldRedirect, newRedirect);

  const appPath = path.join(temp, 'src/app/App.tsx');
  let app = await fs.readFile(appPath, 'utf8');
  const routerPattern = /const router = createBrowserRouter\(([\s\S]*?)\n\);/;
  if (!routerPattern.test(app)) throw new Error('Could not safely locate the official router configuration.');
  app = app.replace(routerPattern, (_match, routes) => "const router = createBrowserRouter(" + routes + ", { basename: '/bot' });");
  await fs.writeFile(appPath, app);

  const buildConfigPath = path.join(temp, 'rsbuild.config.ts');
  let buildConfig = await fs.readFile(buildConfigPath, 'utf8');
  if (!/output:\s*\{/.test(buildConfig)) throw new Error('Could not safely locate RSBuild output settings.');
  buildConfig = buildConfig.replace(/output:\s*\{/, "output: {\n        assetPrefix: '/bot/',");
  await fs.writeFile(buildConfigPath, buildConfig);

  await replaceOnce(temp, 'index.html',
    '<link rel="icon" type="image/svg+xml" href="/deriv-logo.svg" />',
    '<base href="/bot/" />\n        <link rel="icon" type="image/svg+xml" href="/bot/deriv-logo.svg" />');
  const indexPath = path.join(temp, 'index.html');
  let html = await fs.readFile(indexPath, 'utf8');
  html = html.replaceAll('Automate Your Trades | Deriv Bot', 'STRADER | Trading Bot')
             .replaceAll('Deriv Bot', 'STRADER Bot');
  await fs.writeFile(indexPath, html);

  const buildEnv = { ...process.env, CLIENT_ID, APP_ENV: 'production' };
  run('npm', ['ci', '--no-audit', '--no-fund'], temp, buildEnv);
  run('npm', ['run', 'generate:brand-css'], temp, buildEnv);
  run('npm', ['run', 'build'], temp, buildEnv);

  const builtIndex = path.join(temp, 'dist', 'index.html');
  await fs.access(builtIndex);
  const destination = path.join(ROOT, 'public', 'bot');
  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  await fs.cp(path.join(temp, 'dist'), destination, { recursive: true });
  await fs.access(path.join(destination, 'index.html'));
  console.log('STRADER official Deriv Bot built successfully into public/bot.');
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}