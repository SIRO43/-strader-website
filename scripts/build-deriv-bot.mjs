import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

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
  const sessionBootstrap = "<script>\nwindow.__STRADER_AUTH_READY = (async function () {\n  try {\n    const response = await fetch('/api/bot/session', { credentials: 'same-origin', cache: 'no-store' });\n    if (!response.ok) return false;\n    const session = await response.json();\n    if (!session.access_token) return false;\n\n    const accountsResponse = await fetch('https://api.derivws.com/trading/v1/options/accounts', {\n      headers: { Authorization: 'Bearer ' + session.access_token },\n      cache: 'no-store'\n    });\n    if (!accountsResponse.ok) return false;\n    const accountsPayload = await accountsResponse.json();\n    const accountData = accountsPayload && accountsPayload.data;\n    const accounts = Array.isArray(accountData) ? accountData : (accountData && typeof accountData === 'object' ? [accountData] : []);\n    if (!accounts.length) return false;\n\n    const currentLoginId = localStorage.getItem('active_loginid');\n    const selectedAccount = accounts.find(account =>\n      account.account_id === currentLoginId && account.status === 'active'\n    );\n    const isDemoAccount = account => String(account.account_type || '').toLowerCase() === 'demo' || String(account.account_id || '').startsWith('VRT') || String(account.account_id || '').startsWith('VRTC');\n    const activeAccounts = accounts.filter(account => account && account.status === 'active' && account.account_id);\n    const activeAccount = selectedAccount || activeAccounts.find(isDemoAccount) || activeAccounts[0];\n    if (!activeAccount) return false;\n\n    // Preserve STRADER's selected account. Only choose a default when the\n    // existing selection is missing or no longer active in the Deriv account list.\n    const effectiveAccount = selectedAccount || activeAccount;\n    if (!selectedAccount) localStorage.setItem('active_loginid', effectiveAccount.account_id);\n    const reportedAccountType = String(effectiveAccount.account_type || '').toLowerCase();\n    const effectiveAccountType = reportedAccountType === 'demo' || reportedAccountType === 'real'\n      ? reportedAccountType\n      : (effectiveAccount.account_id.startsWith('VRT') || effectiveAccount.account_id.startsWith('VRTC') ? 'demo' : 'real');\n    localStorage.setItem('account_type', effectiveAccountType);\n\n    sessionStorage.setItem('auth_info', JSON.stringify({\n      access_token: session.access_token,\n      token_type: 'bearer',\n      expires_at: session.expires_at,\n      expires_in: Math.max(0, Math.floor((session.expires_at - Date.now()) / 1000)),\n      scope: 'trade account_manage application_read'\n    }));\n    sessionStorage.setItem('deriv_accounts', JSON.stringify(accounts));\n    return true;\n  } catch (error) {\n    console.warn('STRADER session reuse unavailable; connect Deriv from the STRADER dashboard.');\n    return false;\n  }\n})();\nwindow.__STRADER_AUTH_READY.then(function (ready) {\n  if (ready) return;\n  function showConnectNotice() {\n    if (document.getElementById('strader-bot-connect-notice')) return;\n    var panel = document.createElement('section');\n    panel.id = 'strader-bot-connect-notice';\n    panel.setAttribute('role', 'status');\n    panel.style.cssText = 'position:fixed;z-index:2147483646;inset:0;max-width:none;margin:0;padding:20vh 20px 20px;border:0;border-radius:0;background:rgba(7,17,31,.96);color:#f5f8fc;font:14px/1.5 Arial,sans-serif;text-align:center';\n    var heading = document.createElement('strong');\n    heading.textContent = 'Connect Deriv to STRADER';\n    var message = document.createElement('p');\n    message.textContent = 'The Bot could not find an active STRADER connection. Connect Deriv from the main dashboard; the Bot will then reuse that same session.';\n    var link = document.createElement('a');\n    link.href = '/auth/deriv';\n    link.target = '_top';\n    link.textContent = 'Connect Deriv';\n    link.style.cssText = 'display:inline-block;padding:10px 16px;border-radius:7px;background:#00d084;color:#07111f;font-weight:700;text-decoration:none';\n    panel.append(heading, message, link);\n    document.body.appendChild(panel);\n  }\n  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showConnectNotice, { once: true });\n  else showConnectNotice();\n});\n</script>";
  let builtHtml = await fs.readFile(builtIndex, 'utf8');

  if (!builtHtml.includes('window.__STRADER_AUTH_READY')) {
    builtHtml = builtHtml.replace('</head>', sessionBootstrap + '\n</head>');
  }
  const runtimeDiagnostics = "<script>\n(function () {\n  var reportId = 'strader-bot-runtime-diagnostic';\n  function report(kind, detail) {\n    var message = String(detail || 'No additional details available').slice(0, 1200);\n    try {\n      if (window.parent && window.parent !== window) {\n        window.parent.postMessage({ type: 'STRADER_BOT_RUNTIME_ERROR', kind: kind, message: message }, window.location.origin);\n      }\n    } catch (_) {}\n    var panel = document.getElementById(reportId);\n    if (!panel) {\n      panel = document.createElement('section');\n      panel.id = reportId;\n      panel.setAttribute('role', 'alert');\n      panel.style.cssText = 'position:fixed;z-index:2147483647;left:12px;right:12px;top:12px;max-width:900px;margin:auto;padding:14px 16px;border:1px solid #d97706;border-radius:10px;background:#21180d;color:#fff;font:13px/1.5 Arial,sans-serif;box-shadow:0 8px 30px #0008';\n      document.body.appendChild(panel);\n    }\n    panel.replaceChildren();\n    var heading = document.createElement('strong');\n    heading.textContent = 'STRADER Bot detected an error (' + kind + ')';\n    var detailNode = document.createElement('pre');\n    detailNode.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;margin:8px 0;color:#ffe2b8;font:12px/1.45 monospace';\n    detailNode.textContent = message;\n    var reload = document.createElement('button');\n    reload.type = 'button';\n    reload.textContent = 'Reload Bot';\n    reload.style.cssText = 'padding:8px 12px;border:0;border-radius:6px;background:#00d084;color:#07111f;font-weight:bold;cursor:pointer';\n    reload.addEventListener('click', function () { window.location.reload(); });\n    panel.append(heading, detailNode, reload);\n  }\n  window.addEventListener('error', function (event) {\n    var target = event.target;\n    // Resource-load failures (including SVG image hrefs) are not JavaScript exceptions.\n    // Ignore element-targeted error events and report only window-level runtime errors.\n    if (target && target !== window) return;\n    var detail = event.message || (event.error && (event.error.stack || event.error.message)) || '';\n    if (event.filename) detail += (detail ? '\\n' : '') + event.filename + ':' + event.lineno + ':' + event.colno;\n    report('JavaScript error', detail || ('Error event with no message; type=' + event.type + ', target=' + (target && target.tagName || 'window')));\n  }, true);\n  window.addEventListener('unhandledrejection', function (event) {\n    var reason = event.reason;\n    report('Unhandled promise rejection', reason && ((reason.message || String(reason)) + (reason.stack ? '\\n' + reason.stack : '')) || String(reason));\n  });\n  document.addEventListener('click', function (event) {\n    var button = event.target && event.target.closest ? event.target.closest('button,[role=\"button\"]') : null;\n    if (!button || !/^(run|start|run bot)$/i.test((button.innerText || button.getAttribute('aria-label') || '').trim())) return;\n    window.setTimeout(function () {\n      var root = document.getElementById('root');\n      if (root && !root.children.length) report('Bot workspace disappeared after Run', 'The Bot application root became empty after Run, but no JavaScript exception was captured. This points to an application render/unmount issue.');\n    }, 2500);\n  }, true);\n})();\n</script>";
  if (!builtHtml.includes('STRADER_BOT_RUNTIME_ERROR')) {
    builtHtml = builtHtml.replace('</head>', runtimeDiagnostics + '\n</head>');
  }
  await fs.writeFile(builtIndex, builtHtml);

  const jsDirectory = path.join(temp, 'dist', 'static', 'js');
  const jsFiles = await fs.readdir(jsDirectory);
  const appBundle = jsFiles.find(file => /^index\..+\.js$/.test(file));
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


  // Google Drive is optional in STRADER. The upstream Bot template currently
  // leaves its Google OAuth client_id undefined, then initialises Google Identity
  // Services unconditionally during startup. Guard that optional integration so
  // it cannot reject the Bot app before the user can trade.
  const builtJsDirectory = path.join(temp, 'dist', 'static', 'js');
  const builtAppBundle = appBundle;
  const builtBundlePath = bundlePath;
  let builtBundle = await fs.readFile(builtBundlePath, 'utf8');
  const googleDriveInit = 'this.initialise",()=>{gapi.load("client:picker",()=>gapi.client.load(this.discovery_docs))}';
  const guardedGoogleDriveInit = 'this.initialise",()=>{if(!this.client_id)return;gapi.load("client:picker",()=>gapi.client.load(this.discovery_docs))}';
  if (!builtBundle.includes(guardedGoogleDriveInit) && builtBundle.includes(googleDriveInit)) {
    builtBundle = builtBundle.replace(googleDriveInit, guardedGoogleDriveInit);
  }
  const googleInit = 'this.client=google.accounts.oauth2.initTokenClient({client_id:this.client_id,scope:this.scope,callback:e=>{';
  const guardedGoogleInit = 'if(!this.client_id)return;this.client=google.accounts.oauth2.initTokenClient({client_id:this.client_id,scope:this.scope,callback:e=>{';
  if (!builtBundle.includes(guardedGoogleInit)) {
    if (!builtBundle.includes(googleInit)) throw new Error('Could not safely locate the optional Google Drive OAuth initialiser.');
    builtBundle = builtBundle.replace(googleInit, guardedGoogleInit);
  }
  // The STRADER Bot is hosted below /bot/. Its runtime resolves async chunks
  // against the origin root, so retain the bot directory in each chunk path.
  // Do not add a leading slash: Webpack prepends its root publicPath.
  const asyncAssetPathPatches = [
    ['d.u=e=>"/bot/static/js/async/"', 'd.u=e=>"bot/static/js/async/"'],
    ['d.miniCssF=e=>"/bot/static/css/async/"', 'd.miniCssF=e=>"bot/static/css/async/"'],
    ['d.u=e=>"static/js/async/"', 'd.u=e=>"bot/static/js/async/"'],
    ['d.miniCssF=e=>"static/css/async/"', 'd.miniCssF=e=>"bot/static/css/async/"']
  ];
  for (const [prefixed, relative] of asyncAssetPathPatches) {
    if (builtBundle.includes(prefixed)) {
      builtBundle = builtBundle.replace(prefixed, relative);
    } else if (!builtBundle.includes(relative)) {
      throw new Error('Could not safely locate async asset path; expected either ' + prefixed + ' or ' + relative + '.');
    }
  }
  await fs.writeFile(builtBundlePath, builtBundle);

  const originalBundleName = builtAppBundle;
  const bundleHash = createHash('sha256').update(builtBundle).digest('hex').slice(0, 12);
  const cacheBustedBundleName = 'index.strader.' + bundleHash + '.js';
  await fs.rename(builtBundlePath, path.join(builtJsDirectory, cacheBustedBundleName));
  builtHtml = builtHtml.replaceAll('/bot/static/js/' + originalBundleName, '/bot/static/js/' + cacheBustedBundleName);
  await fs.writeFile(builtIndex, builtHtml);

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