const byId = id => document.getElementById(id);
const ui = Object.fromEntries(['account','email','status','guest','workspace','mine','incoming','owner-actions','folders','tracks','list-title','search','player','audio','playing','dialog','dialog-form','dialog-title','dialog-copy','dialog-status','fields','confirm','cancel'].map(id=>[id,byId(id)]));
let library = {folders:[],tracks:[]};
let mine = true;
let folder = null;
let submit;
const message = text => ui.status.textContent = text;

async function api(path,body,options={}) {
  const response = await fetch('/api/'+path,body === undefined ? options : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if (response.status === 401) {
    ui.guest.hidden = false;
    ui.workspace.hidden = ui.account.hidden = true;
    throw new Error('Sign in to open your workspace.');
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Request failed.');
  return payload;
}

function element(tag,text,cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text,action,cls='secondary') {
  const node = element('button',text,cls);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function openDialog(title,copy,action,fields,handler) {
  ui['dialog-title'].textContent = title;
  ui['dialog-copy'].textContent = copy;
  ui['dialog-status'].textContent = '';
  ui.fields.replaceChildren(...fields);
  ui.confirm.textContent = action;
  submit = handler;
  ui.dialog.showModal();
}
function field(label,control) {
  const wrap = element('label',label);
  wrap.append(control);
  return wrap;
}
function input(type,options={}) { return Object.assign(element('input'),{type,required:true},options); }
function destinations(selected) {
  const select = element('select');
  select.append(new Option('Unfiled audio',''));
  for (const item of library.folders.filter(item=>item.mine)) select.append(new Option(item.name,item.id));
  select.value = selected || '';
  return select;
}
function share(kind,item) {
  const email = input('email',{placeholder:'producer@example.com',maxLength:254});
  openDialog('Share '+item.name,'Use the email your producer signs in with. Their files will appear under Shared with me.','Share privately',[field('Producer email',email)],async()=>{
    const result = await api('share',{kind,id:item.id,email:email.value});
    if (result.invite) {
      const url = new URL(result.invite,location.origin).href;
      const link = element('a','Open invitation');
      link.href = url;
      ui.status.replaceChildren(document.createTextNode('Send this private link to '+email.value.trim()+'. '),link);
      const copy = button('Copy invitation',async()=>{
        try { await navigator.clipboard.writeText(url);copy.textContent='Copied'; }
        catch { copy.replaceWith(element('code',url)); }
      });
      ui.status.append(' ',copy);
      return;
    }
    await refresh();
    message('Access granted to '+email.value.trim()+'. Send them this page’s link.');
  });
}
function move(track) {
  const select = destinations(track.folder);
  openDialog('Move audio','Choose a destination in your library. Moving a track into a shared folder gives that folder’s recipients access.','Move audio',[field('Destination folder',select)],async()=>{
    await api('move',{id:track.id,folder:select.value || null});
    await refresh();
    message('Audio moved.');
  });
}
function play(track) {
  ui.player.hidden = false;
  ui.playing.textContent = track.name;
  ui.audio.src = '/api/audio/'+track.id;
  ui.audio.play().catch(()=>message('Press play in the audio player.'));
}
function render() {
  const folders = library.folders.filter(item=>Boolean(item.mine)===mine);
  ui.mine.setAttribute('aria-pressed',String(mine));
  ui.incoming.setAttribute('aria-pressed',String(!mine));
  ui['owner-actions'].hidden = !mine;
  byId('upload').hidden = !mine;
  const ownedTracks = library.tracks.filter(item=>item.mine);
  const filed = ownedTracks.filter(item=>item.folder).length;
  const percent = ownedTracks.length ? Math.round(filed / ownedTracks.length * 100) : 0;
  byId('filed-percent').textContent = percent+'%';
  byId('meter').style.setProperty('--filled',percent+'%');
  const bytes = ownedTracks.reduce((total,item)=>total+item.size,0);
  byId('stored-size').textContent = bytes < 1048576 ? (bytes/1024).toFixed(bytes ? 1 : 0)+' KB' : (bytes/1048576).toFixed(2)+' MB';
  byId('unfiled-count').textContent = (ownedTracks.length-filed)+' unfiled';
  byId('total-tracks').textContent = ownedTracks.length;
  byId('total-folders').textContent = library.folders.filter(item=>item.mine).length;
  byId('total-shared').textContent = library.tracks.filter(item=>!item.mine).length;
  const current = folders.find(item=>item.id===folder);
  folder = current?.id || null;
  ui['list-title'].textContent = current?.name || (mine ? 'All audio' : 'Shared audio');
  ui.folders.replaceChildren();
  for (const item of [{name:'All audio',id:null},...folders]) {
    const row = element('div','','folder');
    const select = button(item.name,()=>{folder=item.id;render();},'view');
    select.setAttribute('aria-pressed',String(folder===item.id));
    row.append(select);
    if (item.mine) {
      const control = button('Share',()=>share('folder',item),'secondary ellipsis');
      control.setAttribute('aria-label','Share folder '+item.name);
      row.append(control);
    }
    ui.folders.append(row);
  }
  const query = ui.search.value.trim().toLowerCase();
  const tracks = library.tracks.filter(track=>Boolean(track.mine)===mine && (!folder || track.folder===folder) && track.name.toLowerCase().includes(query));
  ui.tracks.replaceChildren();
  if (!tracks.length) ui.tracks.append(element('p',query?'No matching audio.':mine?'Upload an audio file to get started.':'Files shared with your email will appear here.','empty'));
  for (const track of tracks) {
    const row = element('article','','row');
    const title = element('div','','row-title');
    const date = new Date(track.created).toLocaleDateString();
    const size = (track.size/1048576).toFixed(2)+' MB';
    title.append(element('strong',track.name),element('p',date+' · '+size+(track.shared?' · Shared':'')));
    const actions = element('div','','actions');
    const download = element('a','Download','button secondary');
    download.href = '/api/audio/'+track.id+'?download=1';
    download.download = track.name;
    actions.append(button('Play',()=>play(track)),download);
    if (track.mine) actions.append(button('Move',()=>move(track)),button('Share',()=>share('track',track)));
    row.append(title,actions);
    ui.tracks.append(row);
  }
}
async function refresh() {
  library = await api('library');
  render();
}
ui.mine.onclick = ()=>{mine=true;folder=null;render();};
ui.incoming.onclick = ()=>{mine=false;folder=null;render();};
ui.search.oninput = render;
byId('stat-library').onclick = ()=>{ui.mine.click();ui['list-title'].scrollIntoView({block:'nearest'});};
byId('stat-shared').onclick = ()=>{ui.incoming.click();ui['list-title'].scrollIntoView({block:'nearest'});};
byId('stat-folders').onclick = ()=>{ui.mine.click();byId('folder-section').scrollIntoView({block:'nearest'});};
byId('close-player').onclick = ()=>{
  ui.audio.pause();
  ui.audio.removeAttribute('src');
  ui.audio.load();
  ui.player.hidden = true;
};
ui.audio.onerror = ()=>{if (!ui.player.hidden) message('This browser could not play this recording. You can still download it.');};
byId('new-folder').onclick = ()=>{
  const name = input('text',{maxLength:100});
  openDialog('New folder','Organize your recordings by show or air date.','Create folder',[field('Folder name',name)],async()=>{
    folder = (await api('folders',{name:name.value})).id;
    await refresh();
    message('Folder created.');
  });
};
byId('upload').onclick = ()=>{
  const file = input('file',{accept:'.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.aiff,.aif'});
  const select = destinations(folder);
  openDialog('Upload audio','Choose a recording up to 40 MB.','Upload audio',[field('Audio file',file),field('Destination folder',select)],async()=>{
    const recording = file.files[0];
    if (recording.size > 40*1024*1024) throw new Error('Choose an audio file of up to 40 MB.');
    ui['dialog-status'].textContent = 'Uploading recording…';
    await api('upload?folder='+encodeURIComponent(select.value),undefined,{method:'POST',body:recording,headers:{'X-File-Name':encodeURIComponent(recording.name)}});
    folder = select.value || null;
    await refresh();
    message('Recording uploaded.');
  });
};
ui.cancel.onclick = ()=>ui.dialog.close();
ui.dialog.addEventListener('cancel',event=>{if(ui.confirm.disabled)event.preventDefault();});
ui['dialog-form'].onsubmit = async event=>{
  event.preventDefault();
  ui.confirm.disabled = ui.cancel.disabled = true;
  try { await submit();ui.dialog.close(); }
  catch (cause) { ui['dialog-status'].textContent = cause.message; }
  finally { ui.confirm.disabled = ui.cancel.disabled = false; }
};
async function configureLocalSignIn() {
  const response = await fetch('/auth/mode');
  if (!response.ok) return;
  byId('guest-copy').textContent = 'Sign in to upload audio or open files shared with your account.';
  byId('site-signin').hidden = true;
  byId('local-auth').hidden = false;
  for (const [id,label] of [['signup','Create account'],['signin','Sign in']]) {
    byId(id).onclick = ()=>{
      const email = input('email',{autocomplete:'email'});
      const password = input('password',{minLength:10,maxLength:128,autocomplete:id==='signup'?'new-password':'current-password'});
      openDialog(label,'Use the email your collaborator will share files with.',label,[field('Email',email),field('Password',password)],async()=>{
        const result = await fetch('/auth/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email.value,password:password.value})});
        if (!result.ok) throw new Error((await result.json()).error);
        location.reload();
      });
    };
  }
  ui.account.querySelector('a').onclick = async event=>{
    event.preventDefault();
    const result = await fetch('/auth/signout',{method:'POST'});
    if (result.ok) location.reload();
    else message('Sign-out failed. Please try again.');
  };
}
try {
  await configureLocalSignIn();
  const user = await api('me');
  ui.email.textContent = user.email;
  await refresh();
  ui.account.hidden = ui.workspace.hidden = false;
  message('');
  const token = new URLSearchParams(location.hash.slice(1)).get('invite');
  if (token) {
    await api('accept',{token});
    history.replaceState(null,'',location.pathname+location.search);
    mine = false;
    await refresh();
    message('Shared audio is ready.');
  }
} catch (cause) {
  message(ui.guest.hidden ? cause.message : '');
}
