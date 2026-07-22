'use strict';
// app_insights.js - local-only assistant answer insights drawer

const INSIGHTS_MAX_SUMMARY=3;
const INSIGHTS_MAX_IMPORTANT=5;
const INSIGHTS_MAX_STRUCTURES=4;
const INSIGHTS_MAX_RECOMMENDATIONS=8;
const INSIGHTS_MAX_SOURCES=12;
const INSIGHTS_SOURCE_ID_RE=/\[(?:F|P|A|W|S)\d+\]/g;
const INSIGHTS_RECOMMENDATION_HEADING_RE=/^(рекомендации|следующие шаги|что сделать|action items?|next steps?|todo)$/i;
const INSIGHTS_SUMMARY_HEADING_RE=/(итог|итоги|вывод|выводы|резюме|заключение|главн|summary|conclusion)/i;
const INSIGHTS_GENERIC_HEADING_RE=/^(детали|подробности|details|details:|разбор)$/i;
const INSIGHTS_TABLE_HEADING_RE=/(таблиц|table|столбц|columns?)/i;
const INSIGHTS_STRUCTURAL_BULLET_RE=/^(?:№|номер|наименование(?:\s+параметра)?|тип|обязательность|описание|путь\s+сохранения\s+данных|новый\s+атрибут|содержимое\s+таблиц[ыа]?|столбцы\s+таблиц[ыа]?)\s*(?:[—:-]|$)/i;
const INSIGHTS_MARKDOWN_TABLE_RE=/^\s*\|.+\|\s*$/;
const INSIGHTS_MARKDOWN_TABLE_SEPARATOR_RE=/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const INSIGHTS_IMPORTANT_RE=/(важн|риск|ошиб|проблем|нельзя|нужно|требует|итог|вывод|blocker|risk|warning|must|should)/i;
const INSIGHTS_DATA_RE=/(?:\d[\d\s.,:%]*|источник|файл|токен|символ|строк|оценк|метрик|процент|сек|мс|source|file|token|metric|score|line)/i;
const INSIGHTS_VALUE_RE=/(важн|риск|ошиб|проблем|нельзя|требует|итог|вывод|связан|провер|локальн|manifest|источник|файл|данн|метрик|решени|ограничени|blocker|risk|warning|source|manifest|metric|decision|constraint)/i;
const INSIGHTS_LOW_VALUE_RE=/(?:^|\s)(?:ответ\s+из\s+mock\s+api|нестриминговый\s+ответ|streaming\s+response|mock\s+api|готовую\s+основу|просто\s+справочн|пример\s+ответа|placeholder|lorem\s+ipsum)(?:\s|$)/i;

let insightsFocusReturn=null;

function insightsText(value){return String(value??'').replace(/\s+/g,' ').trim()}
function insightsListText(value){return insightsText(value).replace(/^\s*(?:[-*+]|\d+[.)]|\[[ xX]\])\s+/,'').replace(/^#{1,6}\s*/,'').replace(/\*\*([^*]+)\*\*/g,'$1').replace(/__([^_]+)__/g,'$1').replace(/`([^`]+)`/g,'$1').replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1').trim()}
function renderInsightsMarkdown(value){
  const source=String(value??'').replace(/!\[([^\]]*)\]\([^)]*\)/g,(_,alt)=>`[изображение: ${alt||'без подписи'}]`);
  return typeof renderMarkdown==='function'?renderMarkdown(source,{allowFileArtifacts:false}):escapeHtml(source);
}
function insightsHeading(line){const match=String(line||'').match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);return match?insightsListText(match[1]):''}
function insightsBullet(line){const match=String(line||'').match(/^\s*(?:[-*+]|\d+[.)]|\[[ xX]\])\s+(.+)$/);return match?insightsListText(match[1]):''}
function insightsKey(value){return insightsListText(value).toLocaleLowerCase()}
function insightsValueScore(value,kind='text'){
  const text=insightsListText(value);
  if(!text||INSIGHTS_LOW_VALUE_RE.test(text))return 0;
  if(text.length<18&&!(kind==='heading'&&(INSIGHTS_SUMMARY_HEADING_RE.test(text)||INSIGHTS_IMPORTANT_RE.test(text))))return 0;
  let score=0;
  if(/\[(?:F|P|A|W|S)\d+\]/.test(text))score+=3;
  if(INSIGHTS_IMPORTANT_RE.test(text))score+=3;
  if(INSIGHTS_VALUE_RE.test(text))score+=2;
  if(INSIGHTS_DATA_RE.test(text))score+=2;
  if(kind==='structure')score+=3;
  if(kind==='heading'&&INSIGHTS_SUMMARY_HEADING_RE.test(text))score+=2;
  if(/[.:;—-]/.test(text)&&text.length>=34)score+=1;
  return score;
}
function insightsHasConcreteEvidence(value){
  const text=insightsListText(value);
  return /\[(?:F|P|A|W|S)\d+\]/.test(text)
    || /(?:^|[\s`])(?:[\w.-]+\/)+[\w.-]+(?::\d+)?\b/.test(text)
    || /\b[\w.-]+\.(?:js|mjs|css|html|json|md|ts|tsx|py|sql|yml|yaml)(?::\d+)?\b/i.test(text)
    || /\b(?:\d[\d\s.,:%]*\s*(?:ms|сек(?:унд)?|ток(?:ен(?:ов)?)?|kb|mb|%|строк(?:а|и)?|файл(?:а|ов)?))\b/i.test(text)
    || /(?:изменить|проверить|добавить|удалить|обновить|настроить|исправить|сравнить)\s+(?:[\w.-]+\/|[\w.-]+\.(?:js|css|html|json|md|ts|tsx|py|sql)\b|\[[FPASW]\d+\])/i.test(text);
}
function insightsHasUsefulStructure(content,groups,recommendations){
  const text=String(content||'');
  const bulletCount=(text.match(/^\s*(?:[-*+]|\d+[.)])\s+/gm)||[]).length;
  const namedStructure=/(?:^|\n)\s*#{1,6}\s*(?:итог|вывод|решени|риск|действ|следующ(?:ий|ие) шаг)/im.test(text);
  const usefulGroup=(groups||[]).some(group=>['summary','important'].includes(group?.key)&&group.items?.length);
  return Boolean((namedStructure&&bulletCount>0&&usefulGroup)||(recommendations?.length&&bulletCount>0));
}
function insightsIsValuable(value,kind='text'){return insightsValueScore(value,kind)>=3}
function insightsPushUnique(items,seen,value,kind='text',limit=Infinity,{requireValue=false}={}){const text=insightsListText(value);const key=text.toLocaleLowerCase();if(!text||seen.has(key)||items.length>=limit)return;if(requireValue&&!insightsIsValuable(text,kind))return;seen.add(key);items.push({kind,text})}
function insightsCleanHeading(value){return insightsListText(value).replace(/^\s*таблица\s*/i,'таблица ').replace(/\s+/g,' ').trim()}
function insightGroup(key,title,kind){return{key,title,kind,items:[],seen:new Set()}}
function insightGroupPush(group,value,kind='text',limit=Infinity,options={}){insightsPushUnique(group.items,group.seen,value,kind,limit,options)}
function insightsFirstSentence(content){const text=String(content||'').split(/\r?\n/).map(insightsListText).find(line=>line&&!insightsHeading(line)&&!INSIGHTS_MARKDOWN_TABLE_RE.test(line));if(!text)return'';const sentence=text.match(/^.{24,220}?[.!?](?:\s|$)/);return sentence?sentence[0].trim():text.slice(0,220).trim()}
function insightsTablePurpose(bullets){const text=bullets.map(insightsListText).join(' ').toLocaleLowerCase();const parts=[];if(/(тип|string|number|boolean|nvarchar|smallint|int)/.test(text))parts.push('типы данных');if(/(обязательн|required|да|нет)/.test(text))parts.push('обязательность');if(/(описани|назначени|description)/.test(text))parts.push('назначение');if(/(путь|сохранени|поле|баз[ае]|database|path)/.test(text))parts.push('место сохранения');if(/(новый\s+атрибут|new\s+attribute)/.test(text))parts.push('признак нового атрибута');return parts}
function insightsTableSummary(heading,bullets){const title=insightsCleanHeading(heading||'таблица');const purpose=insightsTablePurpose(bullets);if(!purpose.length&&title==='таблица из ответа')return'';return purpose.length?`${title}: ${purpose.join(', ')}.`:`${title}: структура и содержимое таблицы.`}
function latestAssistantForInsights(chat=getCurrentChat()){const messages=chat?.messages||[];for(let index=messages.length-1;index>=0;index-=1){const message=messages[index];if(message?.role==='assistant'&&message.status!=='streaming'&&insightsText(message.content))return{message,index}}return{message:null,index:-1}}
function previousUserMessageForAssistant(chat,assistantIndex){const messages=chat?.messages||[];for(let index=assistantIndex-1;index>=0;index-=1){if(messages[index]?.role==='user')return messages[index]}return null}

function buildKeyThoughtGroups(content){
  const groups={
    summary:insightGroup('summary','Суть ответа','summary'),
    important:insightGroup('important','Что важно','important'),
    data:insightGroup('data','Ценные данные','data'),
    structures:insightGroup('structures','Структуры и таблицы','structures'),
  };
  let inRecommendation=false,inSummary=false,inFence=false,tableHeading='',tableBullets=[],currentHeading='';
  const flushTable=()=>{if(!tableHeading)return;insightGroupPush(groups.structures,insightsTableSummary(tableHeading,tableBullets),'structure',INSIGHTS_MAX_STRUCTURES);tableHeading='';tableBullets=[]};
  for(const rawLine of String(content||'').split(/\r?\n/)){
    const line=String(rawLine||'');
    if(line.trim().startsWith('```')){flushTable();inFence=!inFence;continue}
    if(inFence)continue;
    const heading=insightsHeading(line);
    if(heading){
      flushTable();
      currentHeading=heading;
      inRecommendation=INSIGHTS_RECOMMENDATION_HEADING_RE.test(heading);
      inSummary=INSIGHTS_SUMMARY_HEADING_RE.test(heading);
      if(inRecommendation)continue;
      if(INSIGHTS_TABLE_HEADING_RE.test(heading)){tableHeading=heading;continue}
      if(INSIGHTS_GENERIC_HEADING_RE.test(heading))continue;
      insightGroupPush(inSummary?groups.summary:groups.important,heading,'heading',inSummary?INSIGHTS_MAX_SUMMARY:INSIGHTS_MAX_IMPORTANT,{requireValue:true});
      continue;
    }
    if(inRecommendation)continue;
    if(INSIGHTS_MARKDOWN_TABLE_RE.test(line)){
      if(INSIGHTS_MARKDOWN_TABLE_SEPARATOR_RE.test(line))continue;
      if(!tableHeading)tableHeading=currentHeading&&INSIGHTS_TABLE_HEADING_RE.test(currentHeading)?currentHeading:'таблица из ответа';
      tableBullets.push(line.replace(/^\s*\||\|\s*$/g,'').split('|').map(insightsListText).filter(Boolean).join(' — '));
      continue;
    }
    const bullet=insightsBullet(line);
    if(bullet){
      if(tableHeading){tableBullets.push(bullet);continue}
      if(INSIGHTS_TABLE_HEADING_RE.test(bullet)){tableHeading=bullet;continue}
      if(INSIGHTS_STRUCTURAL_BULLET_RE.test(bullet))continue;
      const target=INSIGHTS_DATA_RE.test(bullet)&&!INSIGHTS_IMPORTANT_RE.test(bullet)?groups.data:(INSIGHTS_IMPORTANT_RE.test(bullet)?groups.important:(inSummary?groups.summary:groups.important));
      const limit=target===groups.summary?INSIGHTS_MAX_SUMMARY:(target===groups.data?INSIGHTS_MAX_IMPORTANT:INSIGHTS_MAX_IMPORTANT);
      insightGroupPush(target,bullet,'bullet',limit,{requireValue:true});
      continue;
    }
    if(tableHeading&&insightsText(line)){tableBullets.push(line);continue}
    for(const match of line.matchAll(/\*\*([^*]{2,180})\*\*/g)){
      const value=insightsListText(match[1]);
      if(!INSIGHTS_STRUCTURAL_BULLET_RE.test(value))insightGroupPush(groups.important,value,'bold',INSIGHTS_MAX_IMPORTANT,{requireValue:true});
    }
    if(inSummary&&insightsText(line))insightGroupPush(groups.summary,line,'summary',INSIGHTS_MAX_SUMMARY,{requireValue:true});
  }
  flushTable();
  if(!groups.summary.items.length){
    const fallback=insightsFirstSentence(content);
    if(fallback)insightGroupPush(groups.summary,fallback,'summary',INSIGHTS_MAX_SUMMARY,{requireValue:true});
  }
  return [groups.summary,groups.important,groups.data,groups.structures].filter(group=>group.items.length).map(group=>({key:group.key,title:group.title,kind:group.kind,items:group.items}));
}
function extractKeyThoughts(content){return buildKeyThoughtGroups(content)}
function extractRecommendations(content){const items=[],seen=new Set();let active=false,inFence=false;for(const rawLine of String(content||'').split(/\r?\n/)){const line=String(rawLine||'');if(line.trim().startsWith('```')){inFence=!inFence;continue}if(inFence)continue;const heading=insightsHeading(line);if(heading){active=INSIGHTS_RECOMMENDATION_HEADING_RE.test(heading);continue}if(!active)continue;const bullet=insightsBullet(line);if(bullet)insightsPushUnique(items,seen,bullet,'bullet',INSIGHTS_MAX_RECOMMENDATIONS);else if(insightsText(line))insightsPushUnique(items,seen,line,'text',INSIGHTS_MAX_RECOMMENDATIONS)}return items.slice(0,INSIGHTS_MAX_RECOMMENDATIONS)}
function insightsKindLabel(kind){return{attached_file:'Файл ответа',attachment:'Вложение',project:'Код',project_read:'Фрагмент кода',semantic:'Поиск',agent:'Агент',web:'Веб',library:'Библиотека',project_index:'Индекс',citation:'Ссылка'}[kind]||'Источник'}
function insightsSourceFromRaw(raw={},fallbackKind='citation',origin='Ответ'){const kind=insightsText(raw.kind||fallbackKind);const sourceId=insightsText(raw.sourceId||raw.id||raw.fileId||'');const title=insightsText(raw.title||raw.name||raw.fileName||raw.path||raw.url||sourceId||'Источник');return{kind,sourceId,title,path:insightsText(raw.path||raw.fileName||''),url:insightsText(raw.url||''),startLine:Number.isFinite(Number(raw.startLine))?Number(raw.startLine):null,endLine:Number.isFinite(Number(raw.endLine))?Number(raw.endLine):null,score:Number.isFinite(Number(raw.score))?Number(raw.score):null,tokens:Number.isFinite(Number(raw.tokens))?Number(raw.tokens):0,chars:Number.isFinite(Number(raw.chars||raw.size))?Number(raw.chars||raw.size):0,includedInPayload:raw.includedInPayload===true,origin}}
function insightsNormalizeSourcePart(value){return insightsText(value).replace(/\\/g,'/').toLocaleLowerCase()}
function insightsBasename(value){const normalized=insightsNormalizeSourcePart(value);return normalized.split('/').filter(Boolean).pop()||normalized}
function insightsSourceAliases(source){const aliases=[];const sourceId=insightsNormalizeSourcePart(source.sourceId);const path=insightsNormalizeSourcePart(source.path);const url=insightsNormalizeSourcePart(source.url);const title=insightsNormalizeSourcePart(source.title);const name=insightsBasename(path||title);const canUseLooseName=['attached_file','attachment','library'].includes(source.kind)||!path;if(sourceId){aliases.push(`id:${sourceId}`);if(/^[fpaws]\d+$/.test(sourceId))aliases.push(`short-id:${sourceId}`)}if(path)aliases.push(`path:${path}`);if(url)aliases.push(`url:${url}`);if(name&&canUseLooseName)aliases.push(`name:${name}`);return aliases}
function mergeInsightsSource(target,source){target.origin=[target.origin,source.origin].filter(Boolean).join(', ').split(', ').filter((value,index,array)=>value&&array.indexOf(value)===index).join(', ');target.includedInPayload=target.includedInPayload||source.includedInPayload;target.tokens=target.tokens||source.tokens;target.chars=target.chars||source.chars;target.score=target.score??source.score;target.startLine=target.startLine??source.startLine;target.endLine=target.endLine??source.endLine;if(!target.path&&source.path)target.path=source.path;if(!target.url&&source.url)target.url=source.url;if(!target.sourceId&&source.sourceId)target.sourceId=source.sourceId}
function pushInsightsSource(list,seen,raw,fallbackKind,origin){const source=insightsSourceFromRaw(raw,fallbackKind,origin);if(!source.sourceId&&!source.title&&!source.path&&!source.url)return;const aliases=insightsSourceAliases(source);const existing=list.find(item=>insightsSourceAliases(item).some(alias=>aliases.includes(alias)));if(existing){mergeInsightsSource(existing,source);aliases.forEach(alias=>seen.add(alias));return}if(aliases.some(alias=>seen.has(alias)))return;aliases.forEach(alias=>seen.add(alias));list.push(source)}
function fallbackKindForSourceId(sourceId){const first=String(sourceId||'')[0];return first==='F'?'attached_file':first==='P'?'project':first==='A'?'agent':first==='W'?'web':first==='S'?'semantic':'citation'}
function insightsNumber(...values){for(const value of values){const next=Number(value);if(Number.isFinite(next)&&next>0)return next}return 0}
function attachmentInsightMeta(raw={}){const snapshot=raw?.snapshot&&typeof raw.snapshot==='object'?raw.snapshot:{};const registryId=raw?.fileId||snapshot?.fileId||snapshot?.id||'';const registry=registryId&&Array.isArray(state?.fileRegistry)?state.fileRegistry.find(file=>file?.id===registryId||file?.fileId===registryId):null;const name=insightsText(raw?.name||snapshot?.name||registry?.name||registryId);return{kind:'attachment',sourceId:raw?.sourceId||snapshot?.sourceId||registry?.sourceId||registryId,title:name||'Вложение',path:name,chars:insightsNumber(raw?.size,snapshot?.size,registry?.size),tokens:insightsNumber(raw?.tokens,raw?.tokenCount,snapshot?.tokens,snapshot?.tokenCount,registry?.tokens,registry?.tokenCount)}}
function projectInsightMeta(source={}){return{kind:'project',sourceId:source.sourceId||source.fileId||source.path,title:source.title||source.path||source.sourceId,path:source.path||'',startLine:source.startLine,endLine:source.endLine,score:source.score,tokens:source.tokens,chars:source.size||source.chars,includedInPayload:source.includedInPayload===true}}
function libraryInsightMeta(file={}){return{kind:'library',sourceId:file.sourceId||file.fileId||file.id,title:file.name||file.title||file.id,path:file.name||file.path||'',chars:file.size||file.chars,tokens:file.tokens||file.tokenCount}}
function attachmentInsightIsRelated(raw,assistant,sources){const meta=attachmentInsightMeta(raw);const content=String(assistant?.content||'').toLocaleLowerCase();const aliases=insightsSourceAliases(meta);if(meta.sourceId&&content.includes(`[${String(meta.sourceId).toLocaleLowerCase()}]`))return true;if(meta.title&&content.includes(String(meta.title).toLocaleLowerCase()))return true;return sources.some(source=>insightsSourceAliases(source).some(alias=>aliases.includes(alias)))}
function libraryFileIsRelated(file,assistant,sources){const meta=libraryInsightMeta(file);const content=String(assistant?.content||'').toLocaleLowerCase();const aliases=insightsSourceAliases(meta);if(meta.sourceId&&content.includes(`[${String(meta.sourceId).toLocaleLowerCase()}]`))return true;if(meta.title&&content.includes(String(meta.title).toLocaleLowerCase()))return true;return sources.some(source=>insightsSourceAliases(source).some(alias=>aliases.includes(alias)))}
function projectIndexFileIsRelated(file,assistant,sources){const meta={kind:'project_index',sourceId:file.fileId||file.sourceId||file.path,title:file.path||file.title||file.fileId,path:file.path||'',chars:file.size||0,startLine:file.startLine,endLine:file.endLine};const content=String(assistant?.content||'').toLocaleLowerCase();const path=String(meta.path||meta.title||'').toLocaleLowerCase();const basename=insightsBasename(path);const aliases=insightsSourceAliases(meta);if(meta.sourceId&&content.includes(`[${String(meta.sourceId).toLocaleLowerCase()}]`))return true;if(path&&content.includes(path))return true;if(basename&&basename.length>=6&&content.includes(basename))return true;return sources.some(source=>insightsSourceAliases(source).some(alias=>aliases.includes(alias)))}
function collectRelatedSources(chat,assistant,assistantIndex){const sources=[],seen=new Set();(Array.isArray(assistant?.sourceManifest)?assistant.sourceManifest:[]).forEach(source=>pushInsightsSource(sources,seen,source,source.kind||'citation','sourceManifest'));for(const match of String(assistant?.content||'').matchAll(INSIGHTS_SOURCE_ID_RE)){const sourceId=match[0].slice(1,-1);pushInsightsSource(sources,seen,{sourceId,title:`[${sourceId}]`,kind:fallbackKindForSourceId(sourceId)},fallbackKindForSourceId(sourceId),'citation')}const previous=previousUserMessageForAssistant(chat,assistantIndex);for(const raw of (previous?.attachments||[]).filter(raw=>attachmentInsightIsRelated(raw,assistant,sources)))pushInsightsSource(sources,seen,attachmentInsightMeta(raw),'attachment','previous-user');const idx=chat?.projectIndex||{};for(const source of [...(idx.fileResults||[]),...(idx.results||[])].filter(source=>projectIndexFileIsRelated(source,assistant,sources)).slice(0,8))pushInsightsSource(sources,seen,projectInsightMeta(source),'project','project-results');for(const file of (idx.files||[]).filter(file=>projectIndexFileIsRelated(file,assistant,sources)).slice(0,8))pushInsightsSource(sources,seen,{kind:'project_index',sourceId:file.fileId||file.path,title:file.path,path:file.path,chars:file.size||0,startLine:file.startLine,endLine:file.endLine},'project_index','project-index');for(const file of (state.fileRegistry||[]).filter(file=>libraryFileIsRelated(file,assistant,sources)).slice(0,12))pushInsightsSource(sources,seen,libraryInsightMeta(file),'library','file-registry');return sources.slice(0,INSIGHTS_MAX_SOURCES)}
function projectFolderInfo(chat,sources){const idx=chat?.projectIndex||{};const files=Array.isArray(idx.files)?idx.files:[];const root=insightsText(idx.rootLabel||idx.rootPath||idx.rootId);const projectSources=sources.filter(source=>source.kind==='project'||source.kind==='project_read'||String(source.sourceId||'').startsWith('P'));const canFind=Boolean(root&&(idx.enabled===true||idx.status==='ready')&&files.length);const canRead=typeof readProjectSourceFromPanel==='function'&&projectSources.some(source=>source.path||source.title);return[{label:'можно найти',value:canFind?`${files.length} файлов · ${root}`:'кодовая папка не подключена или индекс пуст'},{label:'уже включено',value:projectSources.length?projectSources.map(source=>source.path||source.title||`[${source.sourceId}]`).slice(0,4).join(', '):'в текущем ответе нет включенных project-источников'},{label:'можно прочитать фрагмент',value:canRead?'доступно явным действием в панели «Код» для найденного разрешенного пути':'нет готового найденного пути для явного чтения'}]}
function responseMetadata(assistant,sources){const content=String(assistant?.content||'');const duration=assistant?.compareMeta?.durationMs||assistant?.generationMs||assistant?.durationMs||assistant?.elapsedMs||assistant?.responseMs||0;const manifestCount=Array.isArray(assistant?.sourceManifest)?assistant.sourceManifest.length:sources.length;const metrics=assistant?.tokenMetrics||{};const rows=[];const modelId=insightsText(assistant?.modelId);const status=insightsText(assistant?.status);if(modelId)rows.push({label:'modelId',value:modelId});if(status)rows.push({label:'status',value:status});rows.push({label:'примерная длина',value:`${content.length.toLocaleString()} зн. · ≈${approxTokens(content).toLocaleString()} ток.`},{label:'sources',value:String(manifestCount)});if(duration)rows.push({label:'generation/compare time',value:`${Math.round(Number(duration)).toLocaleString()} мс`});if(Number.isFinite(Number(metrics.total)))rows.push({label:'tokens',value:`${Number(metrics.input||0)}→${Number(metrics.output||0)} · ${Number(metrics.total)} total`});return rows}
function buildAssistantInsightsSnapshot(chat,assistant,index,latestIndex=index){const keyThoughtGroups=extractKeyThoughts(assistant?.content);const recommendations=extractRecommendations(assistant?.content);const sources=collectRelatedSources(chat,assistant,index);const projectRows=projectFolderInfo(chat,sources);const metadata=responseMetadata(assistant,sources);const hasContent=keyThoughtGroups.some(group=>group.items?.length)||recommendations.length>0;const valuable=hasContent&&(insightsHasConcreteEvidence(assistant?.content)||insightsHasUsefulStructure(assistant?.content,keyThoughtGroups,recommendations));return{assistant,index,keyThoughtGroups,recommendations,sources,projectRows,metadata,valuable,isLatest:index===latestIndex}}
function latestAssistantInsightsSnapshot(chat=getCurrentChat()){const messages=chat?.messages||[];let latestIndex=-1,latestSnapshot=null;for(let index=messages.length-1;index>=0;index-=1){const message=messages[index];if(message?.role!=='assistant'||message.status==='streaming'||!insightsText(message.content))continue;if(latestIndex<0)latestIndex=index;const snapshot=buildAssistantInsightsSnapshot(chat,message,index,latestIndex);if(snapshot.valuable)return snapshot;if(!latestSnapshot)latestSnapshot=snapshot}return latestSnapshot||{assistant:null,index:-1,keyThoughtGroups:[],recommendations:[],sources:[],projectRows:projectFolderInfo(chat,[]),metadata:[],valuable:false,isLatest:true}}
function insightsUpdatedLabel(chat,assistant){return typeof formatTime==='function'?formatTime(assistant?.updatedAt||chat?.updatedAt||assistant?.createdAt):'сейчас'}
function renderInsightsOverview(chat,snapshot){const assistant=snapshot?.assistant;const sources=snapshot?.sources||[];const chips=[`обновлено ${insightsUpdatedLabel(chat,assistant)}`,snapshot?.valuable&&!snapshot?.isLatest?'последний ценный ответ':'актуальный ответ',`${sources.length} источн.`,insightsText(assistant?.modelId)||'модель не указана'].filter(Boolean);return`<div class="insights-overview" data-insights-overview>${chips.map(chip=>`<span>${escapeHtml(chip)}</span>`).join('')}</div>`}
function renderInsightsGroups(groups,emptyText){if(!groups.length)return`<div class="insights-empty">${escapeHtml(emptyText)}</div>`;return`<div class="insights-group-list">${groups.map((group,index)=>`<article class="insights-group insights-group-${escapeHtml(group.kind||group.key)}"><div class="insights-group-head"><span class="insights-group-index">${String(index+1).padStart(2,'0')}</span><h4 data-insights-group-title>${escapeHtml(group.title)}</h4></div><ul class="insights-list">${group.items.map(item=>`<li class="insights-item insights-item-${escapeHtml(item.kind||'text')}">${renderInsightsMarkdown(item.text)}</li>`).join('')}</ul></article>`).join('')}</div>`}
function renderInsightsList(items,emptyText){if(!items.length)return`<div class="insights-empty">${escapeHtml(emptyText)}</div>`;return`<ul class="insights-list">${items.map(item=>`<li class="insights-item insights-item-${escapeHtml(item.kind||'text')}">${renderInsightsMarkdown(item.text)}</li>`).join('')}</ul>`}
function renderRelatedSources(sources){if(!sources.length)return'<div class="insights-empty">Связанные файлы и ссылки не найдены в локальных данных ответа.</div>';return`<div class="insights-source-list">${sources.map(source=>{const id=source.sourceId?`[${escapeHtml(source.sourceId)}]`:'';const line=source.startLine?`стр. ${source.startLine}${source.endLine&&source.endLine!==source.startLine?'-'+source.endLine:''}`:'';const meta=[insightsKindLabel(source.kind),source.path||source.url,line,source.tokens?`≈${source.tokens} ток.`:'',source.score!==null?`оценка ${Number(source.score).toFixed(2)}`:'',source.includedInPayload?'в ответе':'',source.origin].filter(Boolean).join(' · ');const canOpen=typeof canOpenLocalProjectSource==='function'?canOpenLocalProjectSource(source):Boolean(source.path);const openBtn=canOpen?`<button type="button" class="btn ghost btn-sm insights-open-local" data-insights-open-local="1" data-source-id="${escapeHtml(source.sourceId||'')}" data-source-path="${escapeHtml(source.path||'')}" data-source-kind="${escapeHtml(source.kind||'')}" data-source-start-line="${escapeHtml(String(source.startLine||''))}" data-source-end-line="${escapeHtml(String(source.endLine||''))}" aria-label="Открыть локальный источник ${escapeHtml(source.title||source.path||'')}">Открыть</button>`:'';return`<div class="insights-source-row"><span class="source-chip">${id||escapeHtml(insightsKindLabel(source.kind).slice(0,8))}</span><span class="insights-source-main"><span class="insights-source-title">${escapeHtml(source.title)}</span><span class="insights-source-meta">${escapeHtml(meta)}</span>${openBtn?`<span class="insights-source-actions">${openBtn}</span>`:''}</span></div>`}).join('')}</div>`}
function renderProjectFolder(rows){return`<div class="insights-kv-list">${rows.map(row=>`<div class="insights-kv-row"><span>${escapeHtml(row.label)}</span><strong>${escapeHtml(row.value)}</strong></div>`).join('')}</div>`}
function renderMetadata(rows){return`<div class="insights-kv-list">${rows.map(row=>`<div class="insights-kv-row"><span>${escapeHtml(row.label)}</span><strong>${escapeHtml(row.value)}</strong></div>`).join('')}</div>`}
function renderAssistantInsightsPanel(){if(!dom.insightsBody)return;const chat=getCurrentChat();const snapshot=latestAssistantInsightsSnapshot(chat);const assistant=snapshot.assistant;if(!assistant){dom.insightsBody.innerHTML='<div class="insights-empty">В текущем чате ещё нет готового ответа ассистента.</div>';return}const recommendationsSection=snapshot.recommendations.length?`<section class="insights-section" data-insights-section="recommendations"><h3>Действия</h3>${renderInsightsList(snapshot.recommendations,'')}</section>`:'';dom.insightsBody.innerHTML=`${renderInsightsOverview(chat,snapshot)}<section class="insights-section insights-section-key" data-insights-section="key-thoughts"><h3>Главный вывод</h3>${renderInsightsGroups(snapshot.keyThoughtGroups,'В ответе нет достаточно ценных выводов для краткой выжимки.')}</section>${recommendationsSection}<details class="insights-details" open><summary>Источники и технические данные</summary><section class="insights-section" data-insights-section="related-files"><h3>Использованные источники</h3>${renderRelatedSources(snapshot.sources)}</section><section class="insights-section" data-insights-section="project-folder"><h3>Кодовая папка</h3>${renderProjectFolder(snapshot.projectRows)}</section><section class="insights-section" data-insights-section="metadata"><h3>Метаданные ответа</h3>${renderMetadata(snapshot.metadata)}</section></details>`}
function syncAssistantInsightsButton(){if(!dom.insightsBtn)return;const hasAssistant=Boolean(latestAssistantForInsights(getCurrentChat()).message);dom.insightsBtn.disabled=!hasAssistant;dom.insightsBtn.setAttribute('aria-disabled',String(!hasAssistant));dom.insightsBtn.title=hasAssistant?'Показать инсайты последнего ценного ответа':'Нет готового ответа ассистента';if(!hasAssistant&&isAssistantInsightsOpen())closeAssistantInsightsPanel({returnFocus:false})}
function isAssistantInsightsOpen(){return Boolean(dom.insightsPanel?.classList.contains('open'))}
function refreshAssistantInsightsPanel({force=false}={}){syncAssistantInsightsButton();if(force||isAssistantInsightsOpen())renderAssistantInsightsPanel()}
function setAssistantInsightsBackgroundLocked(locked){const el=dom.chatScroll;if(!el)return;if(locked){el._insightsLockedScrollTop=el.scrollTop;if(!el._insightsScrollLockHandler){el._insightsScrollLockHandler=()=>{if(el.classList.contains('insights-scroll-locked')&&el.scrollTop!==el._insightsLockedScrollTop)el.scrollTop=el._insightsLockedScrollTop||0};el.addEventListener('scroll',el._insightsScrollLockHandler,{passive:true})}el.classList.add('insights-scroll-locked');return}el.classList.remove('insights-scroll-locked');if(el._insightsScrollLockHandler){el.removeEventListener('scroll',el._insightsScrollLockHandler);delete el._insightsScrollLockHandler}delete el._insightsLockedScrollTop}
function setAssistantInsightsOpen(open,{keepOverlay=false,returnFocus=true}={}){const panel=dom.insightsPanel;if(!panel)return;if(open){insightsFocusReturn=dom.insightsBtn||document.activeElement;renderAssistantInsightsPanel();setAssistantInsightsBackgroundLocked(true);panel.inert=false;panel.removeAttribute('inert');panel.classList.add('open');panel.setAttribute('aria-hidden','false');dom.insightsBtn?.setAttribute('aria-expanded','true');if(typeof syncOverlay==='function')syncOverlay();if(typeof focusWithin==='function')focusWithin(panel,dom.insightsCloseBtn||panel);else dom.insightsCloseBtn?.focus({preventScroll:true});return}const wasOpen=panel.classList.contains('open');panel.classList.remove('open');panel.setAttribute('aria-hidden','true');panel.inert=true;panel.setAttribute('inert','');dom.insightsBtn?.setAttribute('aria-expanded','false');setAssistantInsightsBackgroundLocked(false);if(!keepOverlay&&typeof syncOverlay==='function')syncOverlay();const target=dom.insightsBtn||insightsFocusReturn;if(returnFocus&&wasOpen&&target&&typeof target.focus==='function'){setTimeout(()=>{if(typeof isFocusableVisible!=='function'||isFocusableVisible(target))target.focus({preventScroll:true})},0)}}
function openAssistantInsightsPanel(){if(!latestAssistantForInsights(getCurrentChat()).message){syncAssistantInsightsButton();return}if(typeof closeChatMenu==='function')closeChatMenu();if(typeof closeSidebar==='function')closeSidebar();if(typeof closeSettings==='function')closeSettings({keepOverlay:true,returnFocus:false});setAssistantInsightsOpen(true)}
function closeAssistantInsightsPanel(options={}){setAssistantInsightsOpen(false,options)}
