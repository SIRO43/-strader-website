const APP_ID = "353mT3gbscRELUZoEIEtE";
const REDIRECT_URI = "https://strader-website.ryansiro0.workers.dev/callback";
const AUTH_URL = "https://auth.deriv.com/oauth2/auth";
const TOKEN_URL = "https://auth.deriv.com/oauth2/token";

function cookieValue(request, name) {
  const header = request.headers.get("Cookie") || "";
  const part = header.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return part ? part.slice(name.length + 1) : null;
}
function b64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function randomString(length = 64) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}
function htmlPage(title, message, redirect = false) {
  const safeTitle = String(title).replace(/[&<>"]/g, "");
  const safeMessage = String(message).replace(/[&<>"]/g, "");
  const redirectScript = redirect ? "<meta http-equiv=\"refresh\" content=\"3;url=/\">" : "";
  const redirectCode = "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="theme-color" content="#07111f">${redirectScript}<title>${safeTitle} | STRADER</title></head><body style="margin:0;background:#07111f;color:#f5f8fc;font:16px Arial;display:grid;min-height:100vh;place-items:center"><main style="width:min(560px,calc(100% - 40px));padding:32px;background:#101e30;border-radius:16px"><h1 style="color:#00d084">STRADER</h1><h2>${safeTitle}</h2><p>${safeMessage}</p><p><a href="/" style="display:inline-block;color:#07111f;background:#00d084;padding:14px 20px;border-radius:8px;font-weight:bold;text-decoration:none">RETURN TO STRADER</a></p><p style="color:#9fb0c5;font-size:13px">If you are not redirected automatically, tap the button above.</p></main>${redirectCode}</body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Normalize the bot URL. The official STRADER-branded Deriv Bot is served
    // from public/bot by the static-assets binding below.
    if (url.pathname === "/bot" && request.method === "GET") {
      return new Response(null, {
        status: 308,
        headers: {
          "Location": "/bot/" + url.search,
          "Cache-Control": "no-store"
        }
      });
    }

    if (url.pathname === "/bot/" && request.method === "GET") {
      // Let the Assets binding resolve the directory index itself. Rewriting
      // /bot/ to /bot/index.html can trigger an Assets redirect back to /bot/,
      // creating an infinite redirect loop when run_worker_first is enabled.
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.pathname === "/api/health") {
      return Response.json({ok:true,service:"STRADER",runtime:"cloudflare-worker",derivOAuth:"configured"}, {headers:{"Cache-Control":"no-store"}});
    }

    if ((url.pathname === "/auth/deriv" || url.pathname === "/auth/deriv/register") && request.method === "GET") {
      const isRegistration = url.pathname === "/auth/deriv/register";
      const state = randomString(32);
      const verifier = randomString(64);
      const challenge = await challengeFor(verifier);
      const payload = b64url(new TextEncoder().encode(JSON.stringify({state,verifier})));
      const auth = new URL(AUTH_URL);
      auth.searchParams.set("response_type","code");
      auth.searchParams.set("client_id",APP_ID);
      auth.searchParams.set("redirect_uri",REDIRECT_URI);
      auth.searchParams.set("scope","trade account_manage application_read");
      if (isRegistration) {
        auth.searchParams.set("prompt","registration");
        auth.searchParams.set("t","Z5947N6BZN24");
        auth.searchParams.set("utm_campaign","strader");
        auth.searchParams.set("utm_medium","affiliate");
      }
      auth.searchParams.set("state",state);
      auth.searchParams.set("code_challenge",challenge);
      auth.searchParams.set("code_challenge_method","S256");
      const destination = auth.toString();
      return new Response(null,{status:302,headers:{
        "Location":destination,
        "Set-Cookie":`strader_oauth=${payload}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
        "Cache-Control":"no-store"
      }});
    }

    if (url.pathname === "/callback" && request.method === "GET") {
      const oauthCookie = cookieValue(request,"strader_oauth");
      const clearState = "strader_oauth=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
      const error = url.searchParams.get("error");
      if (error) {
        const errorCode = String(error).replace(/[^a-zA-Z0-9_.-]/g,"").slice(0,80) || "unknown_error";
        const errorDescription = String(url.searchParams.get("error_description") || "").replace(/[^a-zA-Z0-9 .,;:_()\-]/g,"").slice(0,180);
        const detail = `Deriv authorization was declined or could not be completed. Error: ${errorCode}${errorDescription ? `. Details: ${errorDescription}` : ""}. Please share this error text with STRADER support; do not share passwords or tokens.`;
        return new Response(htmlPage("Sign-in cancelled",detail),{headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState,"Cache-Control":"no-store"}});
      }
      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");
      if (!oauthCookie || !code || !returnedState) {
        return new Response(htmlPage("Sign-in could not be verified","The authorization response was incomplete. Please start again from STRADER."),{status:400,headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState}});
      }
      let saved;
      try { saved = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(oauthCookie.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0)))); } catch {
        return new Response(htmlPage("Sign-in could not be verified","Your temporary sign-in session was invalid. Please start again."),{status:400,headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState}});
      }
      if (!saved.state || saved.state !== returnedState || !saved.verifier) {
        return new Response(htmlPage("Security check failed","The sign-in state did not match. Please start again."),{status:400,headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState}});
      }
      const body = new URLSearchParams({
        grant_type:"authorization_code",
        client_id:APP_ID,
        code,
        code_verifier:saved.verifier,
        redirect_uri:REDIRECT_URI
      });
      let tokenResponse;
      let tokenStatus = 0;
      try {
        const response = await fetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
        tokenStatus = response.status;
        const raw = await response.text();
        try { tokenResponse = JSON.parse(raw); } catch { tokenResponse = {error:"non_json_response"}; }
        if (!response.ok || !tokenResponse.access_token) {
          const reason = String(tokenResponse.error || tokenResponse.code || "token_exchange_rejected").slice(0,100);
          return new Response(htmlPage("Deriv connection failed",`Deriv rejected the token exchange (HTTP ${tokenStatus}; ${reason}). No password or access token is displayed. Please restart sign-in to try again.`),{status:502,headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState,"Cache-Control":"no-store"}});
        }
      } catch {
        return new Response(htmlPage("Deriv connection failed","STRADER could not reach Deriv's token service. Please try connecting again."),{status:502,headers:{"Content-Type":"text/html; charset=utf-8","Set-Cookie":clearState,"Cache-Control":"no-store"}});
      }
      const maxAge = Math.max(60,Math.min(Number(tokenResponse.expires_in)||3600,2592000));
      const tokenCookie = `strader_session=${tokenResponse.access_token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
      const expiryCookie = `strader_session_exp=${Date.now()+maxAge*1000}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
      const headers = new Headers({"Cache-Control":"no-store","Content-Type":"text/html; charset=utf-8"});
      headers.append("Set-Cookie", clearState);
      headers.append("Set-Cookie", tokenCookie);
      headers.append("Set-Cookie", expiryCookie);
      return new Response(htmlPage("Deriv connected","Your Deriv authorization was received successfully. Returning you to your STRADER dashboard…",true),{status:200,headers});
    }

    if (url.pathname === "/api/bot/session" && request.method === "GET") {
      const origin = request.headers.get("Origin");
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if ((origin && origin !== url.origin) || fetchSite === "cross-site") {
        return Response.json({error:"same_origin_required"},{status:403,headers:{"Cache-Control":"no-store"}});
      }
      const token = cookieValue(request,"strader_session");
      const expiry = Number(cookieValue(request,"strader_session_exp") || 0);
      if (!token || (expiry && Date.now() >= expiry)) {
        return Response.json({authenticated:false},{status:401,headers:{"Cache-Control":"no-store","Vary":"Cookie"}});
      }
      // The official Bot needs its access token in its own browser session.
      // This endpoint is same-origin only and never returns refresh tokens.
      return Response.json({
        authenticated:true,
        access_token:token,
        expires_at:expiry || Date.now()+45*60*1000
      },{headers:{"Cache-Control":"no-store, private","Vary":"Cookie"}});
    }

    if (url.pathname === "/login" && request.method === "GET") {
      return Response.redirect(new URL("/auth/deriv",url.origin),302);
    }

    if (url.pathname === "/signup" && request.method === "GET") {
      return Response.redirect(new URL("/auth/deriv/register",url.origin),302);
    }

    if (url.pathname === "/api/logout" && request.method === "POST") {
      const origin = request.headers.get("Origin");
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if ((origin && origin !== url.origin) || fetchSite === "cross-site") {
        return Response.json({error:"same_origin_required"},{status:403,headers:{"Cache-Control":"no-store"}});
      }
      const headers = new Headers({"Cache-Control":"no-store","Content-Type":"application/json"});
      headers.append("Set-Cookie","strader_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax");
      headers.append("Set-Cookie","strader_session_exp=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax");
      headers.append("Set-Cookie","strader_oauth=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax");
      return new Response(JSON.stringify({ok:true,signed_out:true}),{status:200,headers});
    }

    if (url.pathname === "/api/session" && request.method === "GET") {
      const token = cookieValue(request,"strader_session");
      const expiry = Number(cookieValue(request,"strader_session_exp") || 0);
      const authenticated = !!token && (!expiry || Date.now() < expiry);
      return Response.json({authenticated,provider:authenticated?"Deriv":null},{headers:{"Cache-Control":"no-store","Vary":"Cookie"}});
    }

    if (url.pathname === "/api/admin/verify" && request.method === "GET") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      if (!env.STRADER_ADMIN_KEY) return Response.json({error:"admin_not_configured"},{status:503,headers:{"Cache-Control":"no-store"}});
      const suppliedKey = request.headers.get("X-STRADER-ADMIN-KEY") || "";
      if (suppliedKey.length !== env.STRADER_ADMIN_KEY.length || suppliedKey !== env.STRADER_ADMIN_KEY) {
        return Response.json({error:"admin_access_denied"},{status:403,headers:{"Cache-Control":"no-store"}});
      }
      return Response.json({authorized:true},{headers:{"Cache-Control":"no-store"}});
    }

    if (url.pathname === "/api/admin/markup" && request.method === "GET") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      if (!env.STRADER_ADMIN_KEY) return Response.json({error:"admin_not_configured",details:"Admin access has not been configured in Cloudflare yet."},{status:503,headers:{"Cache-Control":"no-store"}});
      const suppliedKey = request.headers.get("X-STRADER-ADMIN-KEY") || "";
      if (suppliedKey.length !== env.STRADER_ADMIN_KEY.length || suppliedKey !== env.STRADER_ADMIN_KEY) {
        return Response.json({error:"admin_access_denied"},{status:403,headers:{"Cache-Control":"no-store"}});
      }
      const dateFrom = url.searchParams.get("date_from") || "";
      const dateTo = url.searchParams.get("date_to") || "";
      const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value+"T00:00:00Z")) && new Date(value+"T00:00:00Z").toISOString().slice(0,10) === value;
      if (!validDate(dateFrom) || !validDate(dateTo) || dateFrom > dateTo) {
        return Response.json({error:"invalid_date_range",details:"Choose a valid date range."},{status:400,headers:{"Cache-Control":"no-store"}});
      }
      try {
        const endpoint = new URL("https://api.derivws.com/applications/v1/markup-statistics");
        endpoint.searchParams.set("date_from",dateFrom);
        endpoint.searchParams.set("date_to",dateTo);
        const upstream = await fetch(endpoint.toString(),{headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}});
        const payload = await upstream.json();
        if (!upstream.ok) {
          const message = payload.errors?.[0]?.message || (upstream.status === 403 ? "Deriv access denied. Reconnect STRADER and approve the application_read permission." : "Deriv markup statistics could not be loaded.");
          return Response.json({error:"markup_statistics_failed",details:message},{status:upstream.status,headers:{"Cache-Control":"no-store"}});
        }
        return Response.json({data:payload.data || payload,meta:payload.meta || null,date_from:dateFrom,date_to:dateTo},{headers:{"Cache-Control":"no-store"}});
      } catch {
        return Response.json({error:"markup_statistics_unavailable",details:"Could not reach Deriv markup statistics. Try again shortly."},{status:502,headers:{"Cache-Control":"no-store"}});
      }
    }


    if (url.pathname === "/api/deriv/accounts" && request.method === "GET") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      try {
        const upstream = await fetch("https://api.derivws.com/trading/v1/options/accounts",{
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const data = await upstream.json();
        return Response.json(data,{status:upstream.status,headers:{"Cache-Control":"no-store"}});
      } catch {
        return Response.json({error:"deriv_accounts_unavailable"},{status:502,headers:{"Cache-Control":"no-store"}});
      }
    }

    if (url.pathname === "/api/deriv/otp" && request.method === "POST") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      let input;
      try { input = await request.json(); } catch {
        return Response.json({error:"invalid_request"},{status:400});
      }
      const accountId = String(input.account_id || "");
      if (!/^[A-Za-z0-9_-]{3,64}$/.test(accountId)) {
        return Response.json({error:"invalid_account_id"},{status:400});
      }
      try {
        const upstream = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,{
          method:"POST",
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const data = await upstream.json();
        return Response.json(data,{status:upstream.status,headers:{"Cache-Control":"no-store"}});
      } catch {
        return Response.json({error:"deriv_otp_unavailable"},{status:502,headers:{"Cache-Control":"no-store"}});
      }
    }


    if (url.pathname === "/api/deriv/trading/otp" && request.method === "POST") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      let input;
      try { input = await request.json(); } catch {
        return Response.json({error:"invalid_request"},{status:400,headers:{"Cache-Control":"no-store"}});
      }
      const accountType = String(input.account_type || "").toLowerCase();
      if (accountType !== "demo" && accountType !== "real") {
        return Response.json({error:"invalid_account_type"},{status:400,headers:{"Cache-Control":"no-store"}});
      }
      try {
        const accountsResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts",{
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const accountsPayload = await accountsResponse.json();
        if (!accountsResponse.ok) return Response.json({error:"accounts_request_failed",details:accountsPayload.errors?.[0]?.message||"Deriv account lookup failed"},{status:accountsResponse.status,headers:{"Cache-Control":"no-store"}});
        const accounts = Array.isArray(accountsPayload.data) ? accountsPayload.data : (accountsPayload.data ? [accountsPayload.data] : []);
        const account = accounts.find(item => String(item.account_type||"").toLowerCase()===accountType && String(item.status||"").toLowerCase()==="active");
        if (!account) return Response.json({error:accountType+"_account_not_found",details:accountType==="real"?"No active real Options account was found. Verify and fund a real Deriv account, then reconnect STRADER.":"No active demo Options account was found."},{status:404,headers:{"Cache-Control":"no-store"}});
        const otpResponse = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(account.account_id)}/otp`,{
          method:"POST",
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const otpPayload = await otpResponse.json();
        if (!otpResponse.ok || !otpPayload.data?.url) return Response.json({error:"trading_otp_failed",details:otpPayload.errors?.[0]?.message||"Deriv did not issue a trading connection"},{status:otpResponse.status||502,headers:{"Cache-Control":"no-store"}});
        const wsUrl = new URL(otpPayload.data.url);
        const expectedPath = accountType==="real" ? "/trading/v1/options/ws/real" : "/trading/v1/options/ws/demo";
        if (wsUrl.protocol !== "wss:" || wsUrl.hostname !== "api.derivws.com" || wsUrl.pathname !== expectedPath) {
          return Response.json({error:"unexpected_trading_endpoint"},{status:502,headers:{"Cache-Control":"no-store"}});
        }
        return Response.json({url:otpPayload.data.url,account_id:account.account_id,currency:account.currency||"USD",account_type:accountType},{headers:{"Cache-Control":"no-store"}});
      } catch {
        return Response.json({error:"trading_connection_unavailable"},{status:502,headers:{"Cache-Control":"no-store"}});
      }
    }

    if (url.pathname === "/api/deriv/demo/otp" && request.method === "POST") {
      const token = cookieValue(request,"strader_session");
      if (!token) return Response.json({error:"not_authenticated"},{status:401,headers:{"Cache-Control":"no-store"}});
      try {
        const accountsResponse = await fetch("https://api.derivws.com/trading/v1/options/accounts",{
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const accountsPayload = await accountsResponse.json();
        if (!accountsResponse.ok) return Response.json({error:"accounts_request_failed",details:accountsPayload.errors?.[0]?.message||"Deriv account lookup failed"},{status:accountsResponse.status,headers:{"Cache-Control":"no-store"}});
        const accounts = Array.isArray(accountsPayload.data) ? accountsPayload.data : [];
        const demo = accounts.find(account => String(account.account_type||"").toLowerCase()==="demo" && String(account.status||"").toLowerCase()==="active");
        if (!demo) return Response.json({error:"active_demo_account_not_found"},{status:404,headers:{"Cache-Control":"no-store"}});
        const otpResponse = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${encodeURIComponent(demo.account_id)}/otp`,{
          method:"POST",
          headers:{"Authorization":`Bearer ${token}`,"Accept":"application/json"}
        });
        const otpPayload = await otpResponse.json();
        if (!otpResponse.ok || !otpPayload.data?.url) return Response.json({error:"demo_otp_failed",details:otpPayload.errors?.[0]?.message||"Deriv did not issue a demo connection"},{status:otpResponse.status||502,headers:{"Cache-Control":"no-store"}});
        const wsUrl = new URL(otpPayload.data.url);
        if (wsUrl.protocol !== "wss:" || wsUrl.hostname !== "api.derivws.com" || wsUrl.pathname !== "/trading/v1/options/ws/demo") {
          return Response.json({error:"unexpected_demo_endpoint"},{status:502,headers:{"Cache-Control":"no-store"}});
        }
        return Response.json({url:otpPayload.data.url,account_id:demo.account_id,currency:demo.currency||"USD",account_type:"demo"},{headers:{"Cache-Control":"no-store"}});
      } catch {
        return Response.json({error:"demo_connection_unavailable"},{status:502,headers:{"Cache-Control":"no-store"}});
      }
    }

    if (url.pathname === "/auth/logout" && request.method === "POST") {
      return new Response(null,{status:204,headers:{"Set-Cookie":"strader_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax","Cache-Control":"no-store"}});
    }

    // Compatibility fallback for Deriv Bot lazy chunks requested from the
    // Worker root (/static/...) instead of the Bot mount (/bot/static/...).
    // Keep this narrowly scoped to Bot async JS/CSS chunks.
    if (
      url.pathname.startsWith("/static/js/async/") ||
      url.pathname.startsWith("/static/css/async/")
    ) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = "/bot" + url.pathname;
      const assetRequest = new Request(assetUrl.toString(), request);
      const assetResponse = await env.ASSETS.fetch(assetRequest);
      const headers = new Headers(assetResponse.headers);
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return new Response(assetResponse.body, { status: assetResponse.status, headers });
    }

    // Recover requests generated by older/cached Bot bundles that accidentally
    // duplicate the /bot prefix (for example /bot//bot/static/css/...).
    // Normalize only Bot asset paths before handing the request to static assets.
    if (url.pathname.startsWith("/bot/")) {
      const normalizedPath = url.pathname
        .replace(/\/{2,}/g, "/")
        .replace(/^\/bot\/bot\//, "/bot/");
      if (normalizedPath !== url.pathname) {
        url.pathname = normalizedPath;
        const normalizedRequest = new Request(url.toString(), request);
        return env.ASSETS.fetch(normalizedRequest);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
