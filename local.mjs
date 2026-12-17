import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile, unlink, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from './dist/server/index.js';

const derive = promisify(scrypt);
const data = resolve(process.env.SGMNT_DATA || '.sgmnt-data');
const files = join(data,'audio');
await mkdir(files,{recursive:true,mode:0o700});
const sqlite = new DatabaseSync(join(data,'segment.sqlite'));
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
sqlite.exec(`CREATE TABLE IF NOT EXISTS schema_version (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);`);
if (!sqlite.prepare('SELECT name FROM schema_version WHERE name=?').get('0001')) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    if (!sqlite.prepare('SELECT name FROM schema_version WHERE name=?').get('0001')) {
      sqlite.exec(await readFile(new URL('./drizzle/0001_initial.sql',import.meta.url),'utf8'));
      sqlite.prepare('INSERT INTO schema_version VALUES (?)').run('0001');
    }
    sqlite.exec('COMMIT');
  } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
const DB = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {bind:(...args)=>({first:()=>statement.get(...args),all:()=>({results:statement.all(...args)}),run:()=>statement.run(...args)})};
  }
};
const BUCKET = {
  put(id,buffer) { return writeFile(join(files,id),Buffer.from(buffer),{flag:'wx',mode:0o600}); },
  delete(id) { return unlink(join(files,id)); },
  async get(id,{range}={}) {
    const path = join(files,id);
    try { await stat(path); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    return {body:Readable.toWeb(createReadStream(path,range && {start:range.offset,end:range.offset+range.length-1}))};
  }
};
const port=Number(process.env.PORT || 8787);
const origin=process.env.SGMNT_ORIGIN || `http://localhost:${port}`;
const expiresIn=7*24*60*60*1000;
const tokenHash = async token => Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(token))).toString('hex');
const cookie = (token,age) => `sgmnt=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${origin.startsWith('https:')?'; Secure':''}`;
const reply = (body,status=200,extra={}) => Response.json(body,{status,headers:{'Cache-Control':'no-store',...extra}});
const tokenFrom = request => request.headers.get('cookie')?.match(/(?:^|;\s*)sgmnt=([0-9a-f]{64})(?:;|$)/)?.[1];

async function auth(request,path,ip) {
  if (request.method !== 'POST' || request.headers.get('origin') !== origin) return reply({error:'Request denied.'},403);
  if (path === '/auth/signout') {
    const token=tokenFrom(request);
    if (token) sqlite.prepare('DELETE FROM sessions WHERE token=?').run(await tokenHash(token));
    return reply({ok:true},200,{'Set-Cookie':cookie('',0)});
  }
  if (path !== '/auth/signup' && path !== '/auth/signin') return reply({error:'Page unavailable.'},404);
  if (Number(request.headers.get('Content-Length')) > 4096 || !request.headers.get('Content-Type')?.startsWith('application/json')) return reply({error:'Invalid request.'},400);
  const body=await request.json().catch(()=>null);
  const email=typeof body?.email==='string' && body.email.trim().toLowerCase();
  const password=body?.password;
  if (!email || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password!=='string' || password.length<10 || password.length>128) return reply({error:'Enter a valid email and a password of 10 to 128 characters.'},400);
  const now=Date.now();
  sqlite.prepare('DELETE FROM auth_attempts WHERE expires < ?').run(now);
  sqlite.prepare('DELETE FROM sessions WHERE expires < ?').run(now);
  const rate=sqlite.prepare('INSERT INTO auth_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').get(ip,now+60000);
  if (rate.count>15) return reply({error:'Please wait a minute and try again.'},429);
  let account=sqlite.prepare('SELECT * FROM accounts WHERE email=?').get(email);
  if (path === '/auth/signup') {
    const salt=randomBytes(16).toString('hex');
    const hash=(await derive(password,salt,64)).toString('hex');
    const id=crypto.randomUUID();
    const result=sqlite.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?,?,?)').run(id,email,salt,hash);
    if (!result.changes) return reply({error:'This email already has an account. Sign in instead.'},409);
    account={id};
  } else {
    const hash=await derive(password,account?.salt || '0'.repeat(32),64);
    if (!account || !timingSafeEqual(hash,Buffer.from(account.hash,'hex'))) return reply({error:'Email or password is incorrect.'},401);
  }
  const token=randomBytes(32).toString('hex');
  sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await tokenHash(token),account.id,now+expiresIn);
  return reply({ok:true},200,{'Set-Cookie':cookie(token,expiresIn/1000)});
}

export async function handle(request, ip) {
  const url=new URL(request.url);
  if (url.origin !== origin) return reply({error:'Invalid request.'},400);
  request.headers.delete('oai-authenticated-user-id');
  request.headers.delete('oai-authenticated-user-email');
  if (url.pathname === '/auth/mode') return reply({local:true});
  if (url.pathname.startsWith('/auth/')) return auth(request,url.pathname,ip);
  const token=tokenFrom(request);
  const account=token && sqlite.prepare('SELECT a.id,a.email FROM sessions s JOIN accounts a ON s.account=a.id WHERE s.token=? AND s.expires>?').get(await tokenHash(token),Date.now());
  if (account) {
    request.headers.set('oai-authenticated-user-id',account.id);
    request.headers.set('oai-authenticated-user-email',account.email);
  }
  return worker.fetch(request,{DB,BUCKET,LOCAL_ACCOUNTS:true});
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) createServer(async (req,res)=>{
  try {
    const url = new URL(req.url,origin);
    const request = new Request(url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:'half'})});
    const response=await handle(request,req.socket.remoteAddress || 'unknown');
    res.writeHead(response.status,Object.fromEntries(response.headers));
    if (response.body && req.method !== 'HEAD') await pipeline(Readable.fromWeb(response.body),res);
    else res.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port,'127.0.0.1',()=>console.log('Segment SGMNT listening at '+origin));
