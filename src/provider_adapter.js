'use strict';

const OPERATION_MODES=Object.freeze(['chat','image','embeddings']);

function normalizeText(value){return String(value||'').trim()}
function normalizeLower(value){return normalizeText(value).toLowerCase()}
function providerKindFromBaseUrl(baseUrl){
  const u=normalizeLower(baseUrl);
  if(!u)return'unknown';
  if(u.includes('api.openai.com/v1'))return'openai';
  if(u.includes('openrouter.ai/api/v1'))return'openrouter';
  if(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/v1\b/.test(u))return'local';
  return'compatible';
}
function isOpenAiChatModel(model){return/^(gpt-|o\d|o-|chatgpt-)/i.test(model)}
function isOpenAiImageModel(model){return/(^|\/)(gpt-image-|dall-e-)/i.test(model)}
function isEmbeddingModel(model){return/(^|\/)(text-embedding-)|(?:embedding|embed)/i.test(model)}
function isKnownImageOnly(model){return isOpenAiImageModel(model)}
function isKnownEmbeddingOnly(model){return isEmbeddingModel(model)}
function isKnownNonImageModel(provider,model){const m=normalizeLower(model);if(provider==='openai')return Boolean(m&&!isKnownImageOnly(m));if(provider==='openrouter')return/^(anthropic|deepseek)\//i.test(m)||/(claude|deepseek)/i.test(m);return false}
function isKnownNonEmbeddingModel(provider,model){const m=normalizeLower(model);if(provider==='openai')return Boolean(m&&!isKnownEmbeddingOnly(m));return false}
function boolOrNull(value){return value===true?true:value===false?false:null}
function modelMetadataText(value){try{return JSON.stringify(value||{}).toLowerCase()}catch{return''}}
function metadataHasImageInput(modelObject){const text=modelMetadataText(modelObject);if(!text)return null;if(/image[_-]?input|vision|input_image|image_url|multimodal|modalities.+image|image.+modalities/.test(text))return true;if(/text[_-]?only/.test(text))return false;return null}
function metadataHasImageOutput(modelObject){const text=modelMetadataText(modelObject);if(!text)return null;if(/image[_-]?output|image[_-]?generation|output_image|images\/generations/.test(text))return true;return null}
function detectModelCapabilities(input={}){
  const provider=input.providerKind||providerKindFromBaseUrl(input.baseUrl);
  const model=normalizeText(input.modelId||input.modelObjectFromModels?.id||input.modelObjectFromModels?.name);
  const lower=normalizeLower(model);
  const imageOnly=isKnownImageOnly(lower);
  const embeddings=isKnownEmbeddingOnly(lower);
  const metadataImageInput=metadataHasImageInput(input.modelObjectFromModels);
  const metadataImageOutput=metadataHasImageOutput(input.modelObjectFromModels);
  const heuristicVision=!imageOnly&&!embeddings&&/(^|\/)(gpt-4o|gpt-4\.1|gpt-5|o[134]|o4|chatgpt-|vision|vl|visual|multimodal|llava|qwen-vl|gemini|claude-3)/i.test(lower);
  const heuristicTextOnly=!imageOnly&&!embeddings&&!heuristicVision&&/(^|\/)(deepseek-chat|text|instruct|llama|mistral|mixtral)\b/i.test(lower);
  const userOverride=input.userOverride&&typeof input.userOverride==='object'?input.userOverride:{};
  const apply=(key,value)=>Object.prototype.hasOwnProperty.call(userOverride,key)?boolOrNull(userOverride[key]):value;
  const imageInput=apply('imageInput',metadataImageInput??(imageOnly?false:(heuristicVision?true:(heuristicTextOnly?false:null))));
  const imageOutput=apply('imageOutput',metadataImageOutput??(imageOnly?true:false));
  const textInput=apply('textInput',!imageOnly);
  const embeddingsCap=apply('embeddings',embeddings?true:null);
  const chatCompletions=apply('chatCompletions',Boolean(textInput&&!embeddings&&!imageOnly));
  const structuredOutput=apply('structuredOutput',provider==='openai'&&!embeddings?true:null);
  const jsonMode=apply('jsonMode',!embeddings?true:null);
  const hasOverride=Object.keys(userOverride).length>0;
  const hasMetadata=Boolean(input.modelObjectFromModels&&(metadataImageInput!==null||metadataImageOutput!==null));
  const reason=hasOverride?'user-override':hasMetadata?'models-metadata':(heuristicVision||heuristicTextOnly||imageOnly||embeddings?'heuristic':'unknown');
  return Object.freeze({
    provider,
    modelId:model,
    textInput,
    imageInput,
    imageOutput,
    embeddings:embeddingsCap,
    chatCompletions,
    structuredOutput,
    jsonMode,
    reason,
    detail:Object.freeze({
      heuristicVision:Boolean(heuristicVision),
      heuristicTextOnly:Boolean(heuristicTextOnly),
      metadataImageInput,
      metadataImageOutput,
    }),
  });
}
function inferModelCapabilities(input={}){
  const baseUrl=typeof input==='string'?'':input.baseUrl;
  const modelId=typeof input==='string'?input:input.modelId;
  const provider=providerKindFromBaseUrl(baseUrl);
  const model=normalizeText(modelId);
  const detected=detectModelCapabilities({baseUrl,modelId:model,providerKind:provider,modelObjectFromModels:input.modelObjectFromModels,userOverride:input.userOverride});
  const image=isKnownImageOnly(model);
  const embeddings=isKnownEmbeddingOnly(model);
  const openAiReasoning=provider==='openai'&&/^(o\d|o-)/i.test(model);
  const openRouterReasoning=provider==='openrouter';
  const knownChat=(provider==='openai'&&isOpenAiChatModel(model))||(!image&&!embeddings&&Boolean(model));
  return Object.freeze({
    provider,
    modelId:model,
    chat:Boolean(knownChat&&!image&&!embeddings),
    image:image?true:null,
    imageInput:detected.imageInput,
    imageOutput:detected.imageOutput,
    textInput:detected.textInput,
    embeddings:detected.embeddings,
    chatCompletions:detected.chatCompletions,
    structuredOutput:detected.structuredOutput,
    jsonMode:detected.jsonMode,
    reason:detected.reason,
    reasoningEffort:Boolean(openAiReasoning),
    reasoning:Boolean(openRouterReasoning),
    confidence:image||embeddings||provider==='openai'||provider==='openrouter'?'high':(model?'medium':'low'),
    labels:Object.freeze({
      chat:knownChat&&!image&&!embeddings?'Chat':'Chat?',
      image:image?'Images':'Images?',
      embeddings:embeddings?'Embeddings':'Embeddings?',
    }),
  });
}
function operationSupport(mode,capabilities,unsupported){
  const op=OPERATION_MODES.includes(mode)?mode:'chat';
  const c=capabilities||inferModelCapabilities({});
  const unsupportedSet=new Set(Array.isArray(unsupported)?unsupported:[]);
  if(unsupportedSet.has(op))return{operation:op,supported:false,confidence:'high',reason:'marked_unsupported'};
  if(op==='image'){if(c.image)return{operation:op,supported:true,confidence:'high',reason:'supported'};if(isKnownNonImageModel(c.provider,c.modelId))return{operation:op,supported:false,confidence:'high',reason:'known_non_image_model'};return{operation:op,supported:true,confidence:'medium',reason:'unknown_endpoint'}}
  if(op==='embeddings'){if(c.embeddings)return{operation:op,supported:true,confidence:'high',reason:'supported'};if(c.embeddings===false)return{operation:op,supported:false,confidence:'high',reason:'marked_non_embedding_model'};if(isKnownNonEmbeddingModel(c.provider,c.modelId))return{operation:op,supported:false,confidence:'high',reason:'known_non_embedding_model'};return{operation:op,supported:true,confidence:'medium',reason:'unknown_endpoint'}}
  if(c.image)return{operation:op,supported:false,confidence:'high',reason:'image_model_in_chat'};
  if(c.embeddings)return{operation:op,supported:false,confidence:'high',reason:'embedding_model_in_chat'};
  return{operation:op,supported:true,confidence:c.confidence,reason:c.chat?'supported':'assumed_compatible'};
}
function buildImagePayload(options={}){
  const model=normalizeText(options.modelId||options.model);
  const prompt=normalizeText(options.prompt);
  const size=normalizeText(options.size)||'1024x1024';
  const n=Math.max(1,Math.min(10,parseInt(options.n,10)||1));
  if(!model)throw new Error('Model ID is required for image generation.');
  if(!prompt)throw new Error('Prompt is required for image generation.');
  return{model,prompt,size,n};
}
function buildEmbeddingPayload(options={}){
  const model=normalizeText(options.modelId||options.model);
  const input=Array.isArray(options.input)?options.input.map(x=>String(x??'')):String(options.input??'');
  if(!model)throw new Error('Model ID is required for embeddings.');
  if(Array.isArray(input)&&!input.some(x=>x.trim()))throw new Error('Input is required for embeddings.');
  if(!Array.isArray(input)&&!input.trim())throw new Error('Input is required for embeddings.');
  return{model,input};
}
function parseImageGenerationResponse(raw){
  const data=Array.isArray(raw?.data)?raw.data:[];
  const images=data.map((item,index)=>{
    const url=normalizeText(item?.url);
    const b64=normalizeText(item?.b64_json);
    const mime=normalizeText(item?.mime_type)||'image/png';
    return{index,url,b64_json:b64,src:url||(b64?`data:${mime};base64,${b64}`:''),revisedPrompt:normalizeText(item?.revised_prompt)};
  }).filter(x=>x.src);
  return{images,created:raw?.created||null,usage:raw?.usage||null};
}
function parseEmbeddingResponse(raw){
  const data=Array.isArray(raw?.data)?raw.data:[];
  const vectors=data.map((item,index)=>Array.isArray(item?.embedding)?item.embedding.map(Number):[]).filter(v=>v.length);
  const dimensions=vectors[0]?.length||0;
  const preview=(vectors[0]||[]).slice(0,8).map(n=>Number.isFinite(n)?Number(n.toFixed(6)):0);
  return{vectors,dimensions,count:vectors.length,preview,usage:raw?.usage||null,model:raw?.model||''};
}
function describeCapabilities(capabilities){
  const c=capabilities||inferModelCapabilities({});
  const parts=[];
  if(c.chat)parts.push('chat');
  if(c.image)parts.push('images');
  if(c.imageInput)parts.push('vision');
  if(c.imageOutput&&!c.image)parts.push('image output');
  if(c.embeddings)parts.push('embeddings');
  if(c.reasoningEffort)parts.push('reasoning_effort');
  if(c.reasoning)parts.push('reasoning');
  return parts.length?parts.join(', '):'unknown';
}

(function exposeProviderAdapter(global){
  const ns=global.LocalChatAI=global.LocalChatAI||{};
  ns.providerAdapter=Object.freeze({
    OPERATION_MODES,
    detectModelCapabilities,
    inferModelCapabilities,
    operationSupport,
    buildImagePayload,
    buildEmbeddingPayload,
    parseImageGenerationResponse,
    parseEmbeddingResponse,
    describeCapabilities,
    providerKindFromBaseUrl,
  });
})(typeof window!=='undefined'?window:globalThis);
