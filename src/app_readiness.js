'use strict';
// Local configuration hints only: readiness does not contact the provider.
function chatReadinessHint(chat){
  if(!chat||state.storage?.loading)return null;
  if(!state.profiles?.length)return{message:'Создайте подключение, чтобы отправлять сообщения.',action:'settings',label:'Настроить'};
  const connection=resolveRequestConnection({chatId:chat.id,strict:false});
  if(connection.connectionError){
    const needsChoice=!connection.profileId;
    return{message:needsChoice&&chat.connectionProfileId?'Подтвердите получателя сообщений.':connection.connectionError,action:needsChoice?'choose':'settings',label:needsChoice?'Выбрать подключение':'Настроить'};
  }
  if(!connection.profileId||!state.profiles.some(profile=>profile.id===connection.profileId))return{message:'Выберите подключение для этого чата.',action:'choose',label:'Выбрать подключение'};
  if(!connection.baseUrl)return{message:'Укажите адрес подключения.',action:'settings',label:'Настроить'};
  if(connection.authMode!=='none'&&!String(connection.apiKey||'').trim())return{message:'Нужен API-ключ.',action:'settings',label:'Указать ключ'};
  if(!String(connection.modelId||'').trim())return{message:'Выберите модель для этого чата.',action:'settings',label:'Выбрать модель'};
  return null;
}
function renderChatReadiness(){
  const container=document.getElementById('chatReadiness');
  if(!container)return;
  const hint=chatReadinessHint(getCurrentChat());
  if(!hint){container.hidden=true;container.dataset.readiness='';return}
  const key=JSON.stringify(hint);
  if(container.dataset.readiness===key&&!container.hidden)return;
  const message=document.createElement('span');message.textContent=hint.message;
  const button=document.createElement('button');button.type='button';button.textContent=hint.label;
  button.addEventListener('click',()=>{if(hint.action==='choose')void chooseQuickConnection();else {
    openSettings(button);
    if(typeof activateSettingsCategory!=='function')return;
    const model=hint.label==='Выбрать модель';
    activateSettingsCategory(model?'model':'connection',{mobileOpen:true});
    if(!model&&currentConnectionProfile()&&isConnectionProfileViewMode())beginConnectionProfileEdit();
    const field=model?dom.modelInput:hint.label==='Указать ключ'?dom.apiKey:dom.baseUrl;
    requestAnimationFrame(()=>{if(field?.getClientRects().length){field.focus();field.scrollIntoView({block:'nearest'})}});
  }});
  container.replaceChildren(message,button);container.dataset.readiness=key;container.hidden=false;
}
