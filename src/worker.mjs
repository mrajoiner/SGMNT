import { assets } from './assets.mjs';

const types = {mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',flac:'audio/flac'};
const limit = 40 * 1024 * 1024;
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
const json = (value, status=200) => Response.json(value,{status,headers});
const error = (message,status=400) => json({error:message},status);

async function api(request, env, url) {
  const owner = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  if (!owner || !email) return error('Sign in to access your workspace.',401);
  const { pathname: path } = url;
  const get = request.method === 'GET';
  if (!get && (request.method !== 'POST' || request.headers.get('origin') !== url.origin)) return error('Request denied.',403);
  const db = (sql,...args) => env.DB.prepare(sql).bind(...args);
  const list = async (sql,...args) => (await db(sql,...args).all()).results;
  const own = (table,id) => db(`SELECT * FROM ${table} WHERE id=? AND owner=?`,id,owner).first();
  if (get && path === '/api/me') return json({email});
  if (get && path === '/api/library') {
    const [folders, tracks] = await Promise.all([
      list("SELECT id,name,created,owner=? AS mine FROM folders f WHERE owner=? OR EXISTS(SELECT 1 FROM shares WHERE kind='folder' AND item=f.id AND email=?) ORDER BY created DESC", owner,owner,email),
      list("SELECT id,name,folder,mime,size,created,owner=? AS mine,owner=? AND EXISTS(SELECT 1 FROM shares WHERE (kind='track' AND item=t.id) OR (kind='folder' AND item=t.folder)) AS shared FROM tracks t WHERE owner=? OR EXISTS(SELECT 1 FROM shares WHERE email=? AND ((kind='track' AND item=t.id) OR (kind='folder' AND item=t.folder))) ORDER BY created DESC", owner,owner,owner,email)
    ]);
    return json({folders,tracks});
  }
  const media = path.match(/^\/api\/audio\/([a-f0-9-]{36})$/);
  if (get && media) {
    const track = await db("SELECT * FROM tracks t WHERE id=? AND (owner=? OR EXISTS(SELECT 1 FROM shares WHERE email=? AND ((kind='track' AND item=t.id) OR (kind='folder' AND item=t.folder))))",media[1],owner,email).first();
    if (!track) return error('Audio file unavailable.',404);
    const incoming = request.headers.get('Range');
    const output = {...headers,'Content-Type':track.mime,'Accept-Ranges':'bytes','Content-Length':String(track.size)};
    if (url.searchParams.has('download')) output['Content-Disposition'] = "attachment; filename*=UTF-8''" + encodeURIComponent(track.name).replace(/[!'()*]/g,value=>'%'+value.charCodeAt(0).toString(16));
    let range;
    if (incoming) {
      const match = incoming.match(/^bytes=(\d*)-(\d*)$/);
      const start = match?.[1] ? Number(match[1]) : Math.max(0,track.size-Number(match?.[2]));
      const end = !match?.[1] || !match[2] ? track.size-1 : Math.min(Number(match[2]),track.size-1);
      if (!match || !(start >= 0 && end >= start && start < track.size)) return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${track.size}`}});
      range = {offset:start,length:end-start+1};
      output['Content-Range'] = `bytes ${start}-${end}/${track.size}`;
      output['Content-Length'] = String(range.length);
    }
    const blob = await env.BUCKET.get(track.id, range ? {range} : {});
    return blob ? new Response(blob.body,{status:range ? 206 : 200,headers:output}) : error('Audio file unavailable.',404);
  }
  if (!get && path === '/api/upload') {
    let name;
    try { name = decodeURIComponent(request.headers.get('X-File-Name') || '').trim(); }
    catch { return error('Invalid file name.'); }
    const ext = name.split('.').pop().toLowerCase();
    const mime = Object.hasOwn(types,ext) && types[ext];
    const size = Number(request.headers.get('Content-Length'));
    const folder = url.searchParams.get('folder') || null;
    if (!name || name.length > 220 || !mime) return error('Choose an MP3, WAV, M4A, or FLAC file.');
    if (!Number.isSafeInteger(size) || size < 1 || size > limit) return error('Choose an audio file of up to 40 MB.',413);
    if (folder && !await own('folders',folder)) return error('Folder unavailable.',404);
    const id = crypto.randomUUID();
    const data = await request.arrayBuffer();
    if (data.byteLength !== size) return error('Incomplete upload.');
    await env.BUCKET.put(id,data);
    try {
      await db('INSERT INTO tracks VALUES(?,?,?,?,?,?,?)',id,owner,folder,name,mime,size,Date.now()).run();
    } catch (cause) {
      await env.BUCKET.delete(id);
      throw cause;
    }
    return json({id},201);
  }
  if (get) return error('Page unavailable.',404);
  if (!/application\/json/i.test(request.headers.get('Content-Type') || '') || Number(request.headers.get('Content-Length')) > 4096) return error('Invalid request.');
  const body = await request.json().catch(()=>null);
  if (!body || typeof body !== 'object') return error('Invalid request.');
  if (path === '/api/folders') {
    const name = typeof body.name === 'string' && body.name.trim();
    if (!name || name.length > 100) return error('Enter a folder name of up to 100 characters.');
    const id = crypto.randomUUID();
    await db('INSERT INTO folders VALUES(?,?,?,?)',id,owner,name,Date.now()).run();
    return json({id},201);
  }
  if (path === '/api/move') {
    if (typeof body.id !== 'string' || !await own('tracks',body.id)) return error('Audio file unavailable.',404);
    if (body.folder !== null && (typeof body.folder !== 'string' || !await own('folders',body.folder))) return error('Folder unavailable.',404);
    await db('UPDATE tracks SET folder=? WHERE id=? AND owner=?',body.folder,body.id,owner).run();
    return json({ok:true});
  }
  if (path === '/api/accept') {
    if (!env.LOCAL_ACCOUNTS || typeof body.token !== 'string' || !/^[a-f0-9-]{72}$/.test(body.token)) return error('Invitation unavailable.',404);
    const invitation = await db('SELECT * FROM invitations WHERE token=? AND email=? AND expires>?',body.token,email,Date.now()).first();
    if (!invitation) return error('Invitation unavailable for this account.',404);
    await db('INSERT OR IGNORE INTO shares VALUES(?,?,?)',invitation.kind,invitation.item,email).run();
    await db('DELETE FROM invitations WHERE token=?',body.token).run();
    return json({ok:true});
  }
  if (path === '/api/share') {
    const table = {folder:'folders',track:'tracks'}[body.kind];
    const recipient = typeof body.email === 'string' && body.email.trim().toLowerCase();
    if (!['folder','track'].includes(body.kind) || typeof body.id !== 'string' || !await own(table,body.id)) return error('Item unavailable.',404);
    if (!recipient || recipient.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient === email) return error('Enter your producer’s sign-in email.');
    if (env.LOCAL_ACCOUNTS) {
      const token = crypto.randomUUID()+crypto.randomUUID();
      await db('INSERT INTO invitations VALUES(?,?,?,?,?)',token,body.kind,body.id,recipient,Date.now()+7*86400000).run();
      return json({invite:'/workspace#invite='+token});
    }
    await db('INSERT OR IGNORE INTO shares VALUES(?,?,?)',body.kind,body.id,recipient).run();
    return json({ok:true});
  }
  return error('Page unavailable.',404);
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request,env,url); }
      catch (cause) { console.error(cause); return error('Something went wrong. Please try again.',500); }
    }
    if (!Object.hasOwn(assets,url.pathname)) return error('Page unavailable.',404);
    const [body,type] = assets[url.pathname];
    return new Response(body,{headers:{...headers,'Content-Type':type,'Content-Security-Policy':"default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; media-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"}});
  }
};
