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

  // Reuse the active STRADER OAuth session inside the official Bot. The Bot
  // requires both auth_info and its account list before its WebSocket starts.
  const sessionBootstrap = "<script>\nwindow.__STRADER_AUTH_READY = (async function () {\n  try {\n    const response = await fetch('/api/bot/session', { credentials: 'same-origin', cache: 'no-store' });\n    if (!response.ok) return false;\n    const session = await response.json();\n    if (!session.access_token) return false;\n\n    const accountsResponse = await fetch('https://api.derivws.com/trading/v1/options/accounts', {\n      headers: { Authorization: 'Bearer ' + session.access_token },\n      cache: 'no-store'\n    });\n    if (!accountsResponse.ok) return false;\n    const accountsPayload = await accountsResponse.json();\n    const accounts = Array.isArray(accountsPayload.data) ? accountsPayload.data : [];\n    if (!accounts.length) return false;\n\n    const activeAccount = accounts.find(account => account.status === 'active') || accounts[0];\n    if (!activeAccount.account_id) return false;\n\n    sessionStorage.setItem('auth_info', JSON.stringify({\n      access_token: session.access_token,\n      token_type: 'bearer',\n      expires_at: session.expires_at,\n      scope: 'trade account_manage application_read'\n    }));\n    sessionStorage.setItem('deriv_accounts', JSON.stringify(accounts));\n    localStorage.setItem('active_loginid', activeAccount.account_id);\n    localStorage.setItem('account_type',\n      activeAccount.account_id.startsWith('VRT') || activeAccount.account_id.startsWith('VRTC') ? 'demo' : 'real'\n    );\n    return true;\n  } catch (error) {\n    console.warn('STRADER session reuse unavailable; standard Bot login remains available.');\n    return false;\n  }\n})();\n</script>";
  let builtHtml = await fs.readFile(builtIndex, 'utf8');
  if (!builtHtml.includes('window.__STRADER_AUTH_READY')) {
    builtHtml = builtHtml.replace('</head>', sessionBootstrap + '\\n</head>');
  }
  await fs.writeFile(builtIndex, builtHtml);

  const jsDirectory = path.join(temp, 'dist', 'static', 'js');
  const jsFiles = await fs.readdir(jsDirectory);
  const appBundle = jsFiles.find(file => /^index\\..+\\.js$/.test(file));
  if (!appBundle) throw new Error('Could not locate the official Bot app bundle.');
  const bundlePath = path.join(jsDirectory, appBundle);
  let bundle = await fs.readFile(bundlePath, 'utf8');
  const mount = 'o.createRoot(document.getElementById("root")).render((0,s.jsx)(()=>(0,s.jsx)(B,{}),{}))';
  const gatedMount = 'Promise.resolve(window.__STRADER_AUTH_READY).then(()=>o.createRoot(document.getElementById("root")).render((0,s.jsx)(()=>(0,s.jsx)(B,{}),{})))';
  if (!bundle.includes(gatedMount)) {
    if (!bundle.includes(mount)) throw new Error('Could not safely locate the official Bot startup mount.');
    bundle = bundle.replace(mount, gatedMount);
    await fs.writeFile(bundlePath, bundle);
  }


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