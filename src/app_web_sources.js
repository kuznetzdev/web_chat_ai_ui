'use strict';
// app_web_sources.js - WEB SEARCH SOURCES

// =============================================================================
// WEB SEARCH SOURCES
// =============================================================================
const WEB_SEARCH_DEFAULT_RESULT_COUNT=5;
const WEB_SEARCH_MAX_RESULT_COUNT=8;
const WEB_SEARCH_SNIPPET_TOKENS=120;

function webSearchResultCount(settings){
  const n=Number(settings?.webSearchResultCount);
  if(!Number.isFinite(n))return WEB_SEARCH_DEFAULT_RESULT_COUNT;
  return Math.max(1,Math.min(WEB_SEARCH_MAX_RESULT_COUNT,Math.floor(n)));
}
function webSearchEnabled(settings){
  return Boolean(settings?.webSearch)&&!settings?.filesOnly&&(settings?.operationMode||'chat')==='chat';
}
function webSearchQuery(chat,settings){
  const lastUser=[...(chat?.messages||[])].reverse().find(m=>m.role==='user');
  const text=[lastUser?.content||'',settings?.systemPrompt||''].join('\n\n').replace(/\s+/g,' ').trim();
  return text.slice(0,4000);
}
function safeWebUrl(value){
  const raw=String(value||'').trim();
  if(!raw)return'';
  try{
    const url=new URL(raw);
    if(url.protocol!=='http:'&&url.protocol!=='https:')return'';
    return url.href;
  }catch{return''}
}
function normalizeWebSearchResult(raw,index){
  const item=raw&&typeof raw==='object'?raw:{};
  const url=safeWebUrl(item.url||item.href||item.link);
  if(!url)return null;
  const sourceId=`W${index+1}`;
  const title=String(item.title||item.name||url).replace(/\s+/g,' ').trim().slice(0,180)||url;
  const snippet=String(item.snippet||item.content||item.text||item.description||'').replace(/\s+/g,' ').trim().slice(0,1600);
  const publishedAt=String(item.publishedAt||item.date||item.updatedAt||'').replace(/\s+/g,' ').trim().slice(0,80);
  const score=Number(item.score);
  return{sourceId,title,url,snippet,publishedAt,score:Number.isFinite(score)?score:null};
}
function normalizeWebSearchResults(results){
  const normalized=[];
  for(const item of Array.isArray(results)?results:[]){
    const next=normalizeWebSearchResult(item,normalized.length);
    if(next)normalized.push(next);
    if(normalized.length>=WEB_SEARCH_MAX_RESULT_COUNT)break;
  }
  return normalized;
}
function webSearchStatusSnapshot(){
  const entry=state?.webSearchStatus||{};
  return{status:entry.status||'idle',query:entry.query||'',resultCount:Number(entry.resultCount)||0,engine:entry.engine||'',warning:entry.warning||'',updatedAt:entry.updatedAt||''};
}
function setWebSearchStatus(next){
  state.webSearchStatus={...(state.webSearchStatus||{}),...next,updatedAt:nowIso()};
}
async function prepareWebSearchSources(chat,settings,{signal=null}={}){
  if(!webSearchEnabled(settings)){
    setWebSearchStatus({status:'disabled',query:'',resultCount:0,engine:'',warning:''});
    return[];
  }
  const query=webSearchQuery(chat,settings);
  if(!query){
    setWebSearchStatus({status:'empty',query:'',resultCount:0,engine:'',warning:''});
    return[];
  }
  const entry=activeRequests?.get(chat?.id);
  if(entry?.webSearchPrepared&&Array.isArray(entry.webSearchSources))return entry.webSearchSources;
  const limit=webSearchResultCount(settings);
  setWebSearchStatus({status:'searching',query,resultCount:0,engine:'',warning:''});
  if(chat?.id&&entry?.requestId)setChatRequestStatus(chat.id,entry.requestId,'web_search','Ищу в интернете...');
  try{
    const response=await fetchProjectJson('/api/web-search',{method:'POST',body:{query,limit},signal});
    const results=normalizeWebSearchResults(response?.results).slice(0,limit);
    setWebSearchStatus({status:'ready',query,resultCount:results.length,engine:String(response?.engine||'web'),warning:''});
    if(entry){
      entry.webSearchPrepared=true;
      entry.webSearchSources=results;
    }
    return results;
  }catch(error){
    const n=typeof normalizeThrown==='function'?normalizeThrown(error,'/api/web-search'):{message:error?.message||String(error)};
    setWebSearchStatus({status:'error',query,resultCount:0,engine:'',warning:n.message||String(error)});
    if(typeof toast==='function')toast(`Веб-поиск недоступен: ${String(n.message||error).slice(0,140)}`,'warn',5000);
    if(entry){
      entry.webSearchPrepared=true;
      entry.webSearchSources=[];
    }
    return[];
  }
}
function formatWebSearchSourcesForModel(sources,{maxTokens=700}={}){
  if(!Array.isArray(sources)||!sources.length)return'';
  let used=0;
  const parts=['\n\n[Web search sources. Short search results were fetched for the current task. Use source ids like [W1] when citing.]'];
  for(const source of sources){
    const remaining=Math.max(0,Math.floor(Number(maxTokens)||0)-used);
    if(remaining<=0)break;
    const title=typeof safeSourceLabelForModel==='function'?safeSourceLabelForModel(source.title||source.url||'web result'):String(source.title||source.url||'web result').replace(/[\r\n]+/g,' ').trim();
    const snippetInput=String(source.snippet||source.text||'');
    const snippetTrim=typeof trimTextToTokenBudget==='function'?trimTextToTokenBudget(snippetInput,Math.min(WEB_SEARCH_SNIPPET_TOKENS,remaining)):{text:snippetInput.slice(0,480),truncated:snippetInput.length>480};
    const tokenEstimate=typeof sourceTokenEstimate==='function'?sourceTokenEstimate(snippetTrim.text):approxTokens(snippetTrim.text);
    used+=tokenEstimate;
    parts.push(`\n--- WEB SOURCE [${source.sourceId||'?'}]: ${title} ---`);
    parts.push(`url: ${safeWebUrl(source.url)}`);
    if(source.publishedAt)parts.push(`date: ${String(source.publishedAt).slice(0,80)}`);
    if(Number.isFinite(Number(source.score)))parts.push(`score: ${Number(source.score).toFixed(3)}`);
    parts.push(`snippet${snippetTrim.truncated?'; truncated: true':''}:`);
    parts.push(typeof safeSourceContentForModel==='function'?safeSourceContentForModel(snippetTrim.text):snippetTrim.text);
  }
  parts.push('\n[End web search sources]');
  return parts.join('\n');
}
