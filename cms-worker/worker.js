// Initial Cloudflare Git deployment: sandbox-only smoke test.
// Senior Horizons: synthetic CMS Blue Button v2 smoke test only.
const BASE = 'https://sandbox.bluebutton.cms.gov/v2';
const CALLBACK = 'https://senior-horizons-api.dark-hall-940a.workers.dev/callback';
const COOKIE = '__Host-sh-oauth';
const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'Content-Type':'text/html; charset=utf-8'};
const clear = COOKIE+'=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
function page(message,status=200,extra={}) {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Senior Horizons sandbox</title><h1>Senior Horizons — CMS sandbox</h1><p>'+message+'</p><p><a href="/">Back to test home</a></p></html>',{status,headers:{...headers,...extra}});
}
function random() { return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join(''); }
function b64url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
export default {
 async fetch(req,env) {
  const u = new URL(req.url);
  if(req.method!=='GET') return page('Method not allowed.',405);
  if(u.origin!==new URL(CALLBACK).origin) return page('Use the registered sandbox hostname.',400);
  if(u.pathname==='/') return page('Synthetic data only. Never enter your real Medicare credentials. <a href="/start">Start CMS sandbox test</a>.');
  if(!['/start','/callback'].includes(u.pathname)) return page('Not found.',404);
  if(!env.CMS_CLIENT_ID || !env.CMS_CLIENT_SECRET || env.CMS_REDIRECT_URI!==CALLBACK) return page('Cloudflare CMS settings are missing or the redirect address does not match.',503);
  try {
   if(u.pathname==='/start') {
    const state=random(),verifier=random();
    const challenge=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    const target=new URL(BASE+'/o/authorize/');
    target.search=new URLSearchParams({client_id:env.CMS_CLIENT_ID,redirect_uri:CALLBACK,response_type:'code',scope:'patient/Coverage.rs',state,code_challenge:challenge,code_challenge_method:'S256'}).toString();
    return new Response(null,{status:302,headers:{...headers,Location:target.href,'Set-Cookie':COOKIE+'='+state+'.'+verifier+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600'}});
   }
   const cookie=(req.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='));
   const [state,verifier]=cookie?cookie.slice(COOKIE.length+1).split('.'):[];
   const finish=(m,s=200)=>page(m,s,{'Set-Cookie':clear});
   if(!state || !verifier || state!==u.searchParams.get('state')) return finish('Session did not match or expired. Start a new test.',400);
   if(u.searchParams.has('error')) return finish('Authorization was declined or unavailable. No data retrieved.',400);
   const code=u.searchParams.get('code');
   if(!code) return finish('No authorization code was received.',400);
   const auth='Basic '+btoa(env.CMS_CLIENT_ID+':'+env.CMS_CLIENT_SECRET);
   const tokenResponse=await fetch(BASE+'/o/token/',{method:'POST',redirect:'error',headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:CALLBACK,code_verifier:verifier})});
   if(!tokenResponse.ok) return finish('CMS token exchange failed. Check the sandbox configuration.',502);
   const token=await tokenResponse.json();
   if(typeof token.access_token!=='string') return finish('CMS did not return an access token.',502);
   try {
    const response=await fetch(BASE+'/fhir/Coverage',{redirect:'error',headers:{Authorization:'Bearer '+token.access_token,Accept:'application/fhir+json'}});
    if(!response.ok) return finish('Authorization worked, but the coverage request failed.',502);
    const bundle=await response.json();
    if(bundle.resourceType!=='Bundle') return finish('Unexpected CMS coverage response.',502);
    return finish('Success: CMS authorization and sample coverage retrieval worked. No coverage records or tokens are displayed or stored by this application. This does not verify a current Medicare Advantage plan.');
   } finally {
    // Best-effort cleanup of the test grant; never log tokens or responses.
    try { await fetch(BASE+'/o/revoke/',{method:'POST',redirect:'error',headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:token.access_token})}); } catch {}
   }
  } catch { return page('Sandbox request failed. Start a new test.',502,{'Set-Cookie':clear}); }
 }
};
