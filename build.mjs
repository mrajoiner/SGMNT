import { readFile, writeFile, mkdir } from 'node:fs/promises';
const files = {'/':['index.html','text/html'], '/app.js':['app.js','text/javascript'], '/style.css':['style.css','text/css'], '/icon.svg':['icon.svg','image/svg+xml'], '/logo.svg':['logo.svg','image/svg+xml']};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([route,[name,type]])=>[route,[await readFile(new URL('./public/'+name,import.meta.url),'utf8'),type+'; charset=utf-8']])));
const target = new URL('./dist/server/',import.meta.url);
await mkdir(target,{recursive:true});
const worker = await readFile(new URL('./src/worker.mjs',import.meta.url),'utf8');
await writeFile(new URL('index.js',target),worker.replace("import { assets } from './assets.mjs';","const assets = "+JSON.stringify(assets)+";"));
