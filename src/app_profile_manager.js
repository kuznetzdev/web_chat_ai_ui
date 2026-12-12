'use strict';

let profileManagerCheckController=null;
let profileManagerCheckVersion=0;

function profileManagerEndpoint(value){
  try{
    const url=new URL(normalizeConnectionBaseUrl(value));
    return url.host+(url.pathname==='/'?'':url.pathname.replace(/\/+$/,''));
  }catch{return 'Адрес не указан'}
}
function profileManagerLinkedCount(id){return (state.chats||[]).filter(chat=>chat.connectionProfileId===id).length}
function profileManagerDraft(){return{baseUrl:String(dom.baseUrl?.value||'').trim(),authMode:document.getElementById('authModeSelect')?.value==='none'?'none':'bearer',apiKey:String(dom.apiKey?.value||'').trim()}}
function profileManagerInvalidateCheck(){
  profileManagerCheckVersion++;
  profileManagerCheckController?.abort();
  profileManagerCheckController=null;
  const status=document.getElementById('profileDraftCheckStatus');
  if(status){status.textContent='';status.dataset.state=''}
  const button=document.getElementById('profileDraftCheckBtn');
  if(button)button.disabled=false;
}
async function profileManagerCheckDraft(){
  profileManagerInvalidateCheck();
  if(typeof connectionProfileEditorMode!=='undefined'&&!['create','edit'].includes(connectionProfileEditorMode))return;
  const version=profileManagerCheckVersion;
  const button=document.getElementById('profileDraftCheckBtn');
  const status=document.getElementById('profileDraftCheckStatus');
  const draft=profileManagerDraft();
  let baseUrl;
  try{baseUrl=normalizeConnectionBaseUrl(draft.baseUrl)}catch{if(status){status.textContent='Проверьте адрес API.';status.dataset.state='error'}return}
  if(draft.authMode!=='none'&&!draft.apiKey){if(status){status.textContent='Укажите ключ доступа.';status.dataset.state='error'}return}
  if(draft.authMode!=='none'&&connectionProfileKeyMismatch(baseUrl,draft.apiKey)){if(status){status.textContent='Введите ключ заново для этого адреса.';status.dataset.state='error'}return}
  const controller=new AbortController();profileManagerCheckController=controller;
  if(button)button.disabled=true;
  if(status){status.textContent='Проверяем доступ к списку моделей…';status.dataset.state='checking'}
  let timer;
  try{
    const headers={};if(draft.authMode!=='none')headers.Authorization=`Bearer ${draft.apiKey}`;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'))},10000)});
    const request=(async()=>{const response=await fetch(buildEndpointUrl(baseUrl,'models'),{method:'GET',headers,signal:controller.signal});if(!response.ok)return{ok:false,status:response.status};const data=await response.json();return{ok:Array.isArray(data?.data),status:response.status}})();
    const response=await Promise.race([request,timeout]);
    if(version!==profileManagerCheckVersion)return;
    if(JSON.stringify(draft)!==JSON.stringify(profileManagerDraft())){profileManagerInvalidateCheck();return}
    if(status){status.textContent=response.ok?'Подключение доступно. Черновик не сохранен.':Number(response.status)===200?'Сервер вернул некорректный список моделей. Черновик не сохранен.':`Сервер ответил с кодом ${Number(response.status)||'ошибки'}. Черновик не сохранен.`;status.dataset.state=response.ok?'success':'error'}
  }catch{
    if(version!==profileManagerCheckVersion)return;
    if(JSON.stringify(draft)!==JSON.stringify(profileManagerDraft())){profileManagerInvalidateCheck();return}
    if(status){status.textContent=controller.signal.aborted?'Время проверки истекло. Черновик не сохранен.':'Не удалось проверить подключение. Проверьте адрес и доступ к серверу.';status.dataset.state='error'}
  }finally{
    clearTimeout(timer);
    if(version===profileManagerCheckVersion){profileManagerCheckController=null;if(button)button.disabled=false}
  }
}
function renderProfileManager(){
  const root=document.getElementById('profileManager');if(!root)return;
  root.replaceChildren();root.className='profile-manager';
  const heading=document.createElement('div');heading.className='profile-manager-heading';heading.textContent='Все подключения';root.append(heading);
  const list=document.createElement('div');list.className='profile-manager-list';root.append(list);
  for(const profile of state.profiles||[]){
    const active=profile.id===state.currentProfileId;const count=profileManagerLinkedCount(profile.id);
    const row=document.createElement('article');row.className='profile-manager-item';if(active)row.dataset.active='true';
    const info=document.createElement('div');info.className='profile-manager-info';
    const title=document.createElement('div');title.className='profile-manager-title';
    const name=document.createElement('strong');name.textContent=profile.name||'Без названия';title.append(name);
    if(active){const badge=document.createElement('span');badge.className='profile-manager-badge';badge.textContent='Текущее';title.append(badge)}
    const endpoint=document.createElement('span');endpoint.className='profile-manager-endpoint';endpoint.textContent=profileManagerEndpoint(profile.baseUrl);
    const meta=document.createElement('span');meta.className='profile-manager-meta';meta.textContent=`Чатов: ${count}`;
    info.append(title,endpoint,meta);row.append(info);
    const actions=document.createElement('div');actions.className='profile-manager-actions';
    if(!active){const use=document.createElement('button');use.type='button';use.className='btn btn-secondary btn-sm';use.textContent='Выбрать';use.addEventListener('click',()=>{Promise.resolve(applyProfile(profile.id)).catch(reportConnectionProfilePersistenceError)});actions.append(use)}
    const remove=document.createElement('button');remove.type='button';remove.className='btn btn-ghost btn-sm profile-manager-delete';remove.textContent='Удалить';remove.disabled=count>0||active||(state.profiles||[]).length<=1;remove.title=count?'Сначала отвяжите все чаты от подключения.':active?'Текущее подключение нельзя удалить.':(state.profiles||[]).length<=1?'Последнее подключение нельзя удалить.':'Удалить подключение';remove.addEventListener('click',async()=>{remove.disabled=true;try{await deleteUnusedProfile(profile.id)}catch(error){reportConnectionProfilePersistenceError(error)}finally{renderProfileManager()}});actions.append(remove);
    row.append(actions);list.append(row);
  }
  if(!(state.profiles||[]).length){const empty=document.createElement('p');empty.className='profile-manager-empty';empty.textContent='Подключений пока нет. Создайте профиль ниже.';list.append(empty)}
}
function initProfileManager(){
  const save=document.getElementById('profileEditorSaveBtn');
  if(save&&!document.getElementById('profileDraftCheckBtn')){
    const button=document.createElement('button');button.id='profileDraftCheckBtn';button.type='button';button.className='btn btn-secondary';button.textContent='Проверить без сохранения';button.addEventListener('click',profileManagerCheckDraft);save.before(button);
    const status=document.createElement('span');status.id='profileDraftCheckStatus';status.className='profile-draft-check-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');save.parentElement.after(status);
    for(const field of ['baseUrl','apiKey','authModeSelect','profileName'].map(id=>document.getElementById(id))){field?.addEventListener('input',profileManagerInvalidateCheck);field?.addEventListener('change',profileManagerInvalidateCheck)}
    for(const id of ['profileEditorCancelBtn','editProfileBtn','createProfileBtn','renameProfileBtn','profileSelect'])document.getElementById(id)?.addEventListener(id==='profileSelect'?'change':'click',profileManagerInvalidateCheck);
    save.addEventListener('click',profileManagerInvalidateCheck);
  }
  renderProfileManager();
}

// The single model input belongs to the draft only while the editor is open.
let chatModelPosition;
function syncProfileModelField(mode){
  const field=document.getElementById('chatModelField');
  const slot=document.getElementById('profileModelSlot');
  if(!field||!slot)return;
  if(!chatModelPosition){
    chatModelPosition=document.createComment('chat model');
    field.before(chatModelPosition);
  }
  const draft=mode==='create'||mode==='edit';
  if(draft)slot.append(field);
  else if(field.parentElement===slot)chatModelPosition.after(field);
  field.querySelector('label').textContent=draft?'Модель по умолчанию для новых чатов':'Model ID · модель текущего чата';
}
