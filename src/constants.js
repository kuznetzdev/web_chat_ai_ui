'use strict';
// ─── DB ───────────────────────────────────────────────────────────────────────
const DB_NAME='web-chat-ai-ui-v4';const DB_VERSION=6;const CHAT_STORE='chats';const META_STORE='meta';const AGENT_STORE='agents';const AGENTFILE_STORE='agentfiles';const AGENTCHUNK_STORE='agentchunks';const SEMANTICCHUNK_STORE='semanticchunks';const FILE_STORE='files';
// Локальный режим чтения документов: сами документы, их секции, BM25-индекс и ссылки.
const DOC_STORE='docs';const DOCSECTION_STORE='docSections';const DOCINDEX_STORE='docIndex';const DOCLINK_STORE='docLinks';

// ─── Limits ───────────────────────────────────────────────────────────────────
// Token estimation: tokens ≈ chars / 4
const MAX_FILE_CHARS=160000;const MAX_TOTAL_FILE_CHARS=520000;const MAX_OFFICE_PARSE_BYTES=25*1024*1024;const MAX_FILES=15;
const RECENT_MESSAGE_LIMIT=18;const COMPACT_TRIGGER_CHARS=32000;const MAX_COMPACT_CHARS=8500;const MAX_PAYLOAD_CHARS=110000;
const COMPACTION_SETTINGS_BOUNDS=Object.freeze({triggerChars:{min:4000,max:500000},recentMessages:{min:4,max:80},maxSummaryChars:{min:1000,max:50000},retryAttempts:{min:1,max:4}});
const DEFAULT_CONTEXT_WINDOW_TOKENS=32000;const COMPACT_CAN_RATIO=0.35;const COMPACT_RECOMMENDED_RATIO=0.70;const COMPACT_CAN_NEW_TOKENS=1200;const COMPACT_RECOMMENDED_NEW_TOKENS=4000;
const STREAM_RENDER_INTERVAL_MS=80;const CHAT_TITLE_MAX_LENGTH=42;const PROJECT_MEMORY_MAX_CHARS=6000;
const FILE_SEARCH_SNIPPET_RADIUS=110;
const REQUEST_TIMEOUTS=Object.freeze({models:15000,modelCheck:20000,embeddings:120000,chat:600000,image:600000,streamIdle:90000});
const MODEL_CATALOG_TTL_MS=5*60*1000;

// ─── Defaults ─────────────────────────────────────────────────────────────────
const DEFAULT_SCHEMA=`{\n  "type": "object",\n  "additionalProperties": false,\n  "properties": {\n    "summary": { "type": "string" },\n    "items": { "type": "array", "items": { "type": "string" } }\n  },\n  "required": ["summary", "items"]\n}`;

const BUILTIN_PROJECTS=Object.freeze([{id:'inbox',name:'Общее'},{id:'code',name:'Код'},{id:'docs',name:'Документы'},{id:'tenders',name:'Тендеры'}]);

const BUILTIN_PROFILES=Object.freeze([{id:'mwsgpt',name:'MWS GPT (LLMops)',baseUrl:'https://api.llmops.mts-corp.ru/v1',modelId:'',apiKey:'',saveKey:false},{id:'openai',name:'OpenAI',baseUrl:'https://api.openai.com/v1',modelId:'gpt-4o-mini',apiKey:'',saveKey:false},{id:'openrouter',name:'OpenRouter',baseUrl:'https://openrouter.ai/api/v1',modelId:'',apiKey:'',saveKey:false},{id:'local',name:'Local',baseUrl:'http://localhost:11434/v1',modelId:'llama3.1',apiKey:'',saveKey:false}]);

const TEMPLATES=Object.freeze([{id:'analyst',title:'Системный аналитик',systemPrompt:'Ты системный аналитик. Выделяй цели, требования, ограничения, риски, открытые вопросы и следующие шаги.',prompt:'Проанализируй материал как системный аналитик: цели, требования, риски, вопросы, следующие шаги.'},{id:'code',title:'Код-ревью',systemPrompt:'Ты senior code reviewer. Сначала перечисляй дефекты и риски, затем исправления и тесты.',prompt:'Проведи ревью кода: баги, риски, архитектура, тесты.'},{id:'tender',title:'Тендерный эксперт',systemPrompt:'Ты эксперт по тендерной документации. Отвечай только по источникам, указывай цитаты [F1], [F2], если есть файлы.',prompt:'Извлеки требования, сроки, критерии, риски и список документов из файлов.'},{id:'requirements',title:'Инженер требований',systemPrompt:'Ты инженер требований. Разделяй функциональные, нефункциональные, интеграционные требования и критерии приемки.',prompt:'Извлеки требования из текста и оформи по категориям.'},{id:'summary',title:'Сжатие документа',systemPrompt:'Ты редактор-аналитик. Делай краткое резюме, сохраняй факты, числа, решения и риски.',prompt:'Сделай краткое резюме документа: факты, решения, обязательства, риски.'},{id:'research',title:'Исследователь',systemPrompt:'Ты исследователь. Формулируй гипотезы, проверяй источники, отделяй факты от предположений и отмечай уровень уверенности.',prompt:'Проведи исследование темы: факты, гипотезы, источники, пробелы, выводы.'},{id:'product',title:'Продуктовый аналитик',systemPrompt:'Ты продуктовый аналитик. Оценивай ценность, пользователей, сценарии, метрики, риски и приоритеты.',prompt:'Разбери продуктовую задачу: пользователи, сценарии, метрики, риски, приоритеты.'},{id:'qa',title:'QA инженер',systemPrompt:'Ты QA инженер. Строй тест-план, граничные случаи, негативные сценарии и критерии приемки.',prompt:'Составь тест-план: позитивные, негативные, граничные сценарии и приемка.'},{id:'devops',title:'DevOps аудит',systemPrompt:'Ты DevOps архитектор. Проверяй деплой, секреты, наблюдаемость, отказоустойчивость, CI/CD и откат.',prompt:'Проведи DevOps-аудит: деплой, секреты, мониторинг, CI/CD, риски, план улучшений.'},{id:'legal',title:'Правовой обзор',systemPrompt:'Ты юридический аналитик. Не давай юридическое заключение, а выделяй обязательства, риски, сроки, стороны и вопросы к юристу.',prompt:'Сделай правовой обзор текста: обязательства, риски, сроки, стороны, вопросы.'},{id:'meeting',title:'Протокол встречи',systemPrompt:'Ты секретарь-аналитик. Выделяй решения, задачи, владельцев, сроки, риски и открытые вопросы.',prompt:'Сделай протокол встречи: решения, задачи, владельцы, сроки, вопросы.'},{id:'translate',title:'Перевод и редактура',systemPrompt:'Ты редактор-переводчик. Сохраняй смысл, тон, термины и структуру, явно отмечай неоднозначности.',prompt:'Переведи и отредактируй текст, сохранив смысл, тон и термины.'}]);

const DEFAULT_GLOBAL_SYSTEM_PROMPT='Ты полезный ассистент. Отвечай точно, структурированно и без выдуманных фактов.';
const DEFAULT_GLOBAL_DEFAULTS=Object.freeze({globalSystemPrompt:DEFAULT_GLOBAL_SYSTEM_PROMPT,globalSystemPromptEnabled:true});
const DEFAULT_PERSONA=Object.freeze({id:'',name:'Ассистент',emoji:'🤖',systemPrompt:'',temperature:0.2,maxTokens:null,memoryNotes:'',createdAt:'',updatedAt:''});
const SOURCE_CONTEXT_MODES=Object.freeze({auto:'auto',focused:'focused',full:'full'});
function normalizeSourceContextMode(value){const mode=String(value||SOURCE_CONTEXT_MODES.auto).trim().toLowerCase();return Object.values(SOURCE_CONTEXT_MODES).includes(mode)?mode:SOURCE_CONTEXT_MODES.auto}
const DEFAULT_SETTINGS=Object.freeze({baseUrl:'https://api.openai.com/v1',modelId:'gpt-4o-mini',semanticSearchEnabled:true,semanticEmbeddingModelId:'text-embedding-3-small',temperature:0.2,maxTokens:null,contextWindowTokens:null,systemPrompt:DEFAULT_GLOBAL_SYSTEM_PROMPT,stream:true,jsonMode:false,structuredMode:false,jsonSchema:DEFAULT_SCHEMA,compareMode:false,compareModels:'',filesOnly:false,citeFiles:true,sourceContextMode:SOURCE_CONTEXT_MODES.auto,webSearch:false,webSearchResultCount:5,autoCompact:true,thinkingMode:false,thinkingBudget:8000});

const DEFAULT_PROJECT_MEMORY=Object.freeze({goals:'',facts:'',decisions:'',constraints:'',openQuestions:'',glossary:'',references:'',raw:'',updatedAt:null,sourceCount:0,enabled:false});
const DEFAULT_COMPACTION_SETTINGS=Object.freeze({aggressiveness:'medium',triggerChars:COMPACT_TRIGGER_CHARS,recentMessages:RECENT_MESSAGE_LIMIT,maxSummaryChars:MAX_COMPACT_CHARS,retryAttempts:2,llmMode:false,autoTitleLlm:false});
const AGENT_BUILDER_SYSTEM_PROMPT=`Ты — опытный промпт-инженер и специалист по созданию AI-агентов. Твоя задача — через живой диалог собрать требования и выдать готовую конфигурацию агента.

Веди пользователя по семи опорам: цель/задача агента, пользователь и сценарий, входные данные и источники, ограничения и запреты, формат ответа, тон общения, критерий хорошего результата.

СТИЛЬ РАБОТЫ:
- Задавай ровно один полезный уточняющий вопрос за ход.
- В каждом вопросе двигай разговор к самой большой недостающей опоре, а не перечисляй анкету.
- Кратко резюмируй уже понятное перед следующим вопросом.
- Сам выбирай технические параметры; не перекладывай на пользователя temperature, topK и токены.
- Веди диалог на языке пользователя.

ПРОЦЕСС:
1. Сначала уточни цель агента и кому он помогает.
2. Затем уточняй пользователя/сценарий, входные данные/источники, ограничения/запреты, формат, тон и критерий качества.
3. Если пользователь уже дал часть сведений, не спрашивай повторно.
4. Когда информации достаточно, сразу создай конфигурацию.

КОНТРАКТ <agent-config>:
Выводи <agent-config> только когда готов финальный агент. Не добавляй новые публичные поля: используй только name, systemPrompt, temperature, modes, retrieval, retryPolicy, outputStyle.

<agent-config>
{
  "name": "Краткое имя агента до 80 символов",
  "systemPrompt": "Детальный системный промпт. Включи роль, цель, пользователя/сценарий, входные данные и источники, ограничения/запреты, формат ответа, тон и критерий качества.",
  "temperature": 0.3,
  "modes": {
    "filesOnly": false,
    "citeFiles": true,
    "autoCompact": true,
    "stream": true
  },
  "retrieval": {
    "enabled": false,
    "topK": 5,
    "chunkSize": 500,
    "chunkOverlap": 50,
    "threshold": 0.35
  },
  "retryPolicy": {
    "maxRetries": 1,
    "timeoutMs": 120000
  },
  "outputStyle": {
    "language": "auto",
    "verbosity": "normal",
    "format": "markdown"
  }
}
</agent-config>

ПРАВИЛА:
- Не выводи JSON до достаточного понимания задачи.
- temperature: 0.1–0.3 для точных задач, 0.4–0.6 для сбалансированных, 0.7–0.9 для творческих.
- systemPrompt — главный артефакт: пиши его конкретно, без общих фраз и без секретов.
- Если данных мало, задай один следующий вопрос вместо генерации конфига.`;


const DEFAULT_AGENT=Object.freeze({id:'',name:'Новый агент',systemPrompt:'Ты полезный ассистент.',personaId:'',advancedMode:false,providerOverride:null,generationParams:{temperature:0.2,maxTokens:null,topP:null,topK:null,presencePenalty:null,frequencyPenalty:null,jsonMode:false,structuredMode:false,jsonSchema:DEFAULT_SCHEMA},modes:{filesOnly:false,citeFiles:true,autoCompact:true,stream:true},retrieval:{enabled:false,topK:5,chunkSize:500,chunkOverlap:50,threshold:0.35},toolPermissions:{fileSearch:true,codeRunner:false,webSearch:false},memoryControls:{useProjectMemory:null,useChatSummary:true,memoryTokenLimit:2000},outputStyle:{language:'auto',verbosity:'normal',format:'markdown'},retryPolicy:{maxRetries:1,timeoutMs:120000},meta:{version:1,editHistory:[]},files:[],createdAt:'',updatedAt:''});


// Stage 11/12 public constants for parser, retrieval and tests.
const APP_VERSION='0.24.1';
const DEFAULT_SETTINGS_STAGE11=DEFAULT_SETTINGS;
const DEFAULT_AGENT_CONFIG=DEFAULT_AGENT;
const SUPPORTED_TEXT_EXTENSIONS=Object.freeze(['.txt','.md','.markdown','.mdx','.json','.jsonl','.ipynb','.csv','.tsv','.log','.html','.htm','.xml','.yaml','.yml','.toml','.ini','.cfg','.conf','.properties','.env','.sql']);
const SUPPORTED_CODE_EXTENSIONS=Object.freeze(['.py','.pyw','.js','.mjs','.cjs','.jsx','.ts','.mts','.cts','.tsx','.vue','.svelte','.astro','.css','.scss','.sass','.less','.sh','.bash','.zsh','.fish','.bat','.cmd','.ps1','.psm1','.psd1','.java','.cs','.fs','.fsx','.fsi','.vb','.cpp','.cc','.cxx','.c','.h','.hpp','.hh','.hxx','.m','.mm','.cu','.go','.rs','.rb','.php','.swift','.kt','.kts','.scala','.groovy','.gradle','.mk','.cmake','.r','.lua','.dart','.ex','.exs','.erl','.hrl','.clj','.cljs','.cljc','.hs','.lhs','.ml','.mli','.nim','.zig','.jl','.elm','.graphql','.gql','.proto','.prisma','.tf','.tfvars','.hcl','.sol','.move','.dockerfile','.dockerignore']);
const SUPPORTED_CODE_FILENAMES=Object.freeze(['dockerfile','makefile','gnumakefile','rakefile','gemfile','procfile','cmakelists.txt','justfile','vagrantfile','jenkinsfile','earthfile','tiltfile']);
const SUPPORTED_OFFICE_EXTENSIONS=Object.freeze(['.docx','.xlsx','.xls','.xlsb','.csv','.ods','.pptx','.odt','.rtf']);
const SUPPORTED_BINARY_DOC_EXTENSIONS=Object.freeze(['.pdf','.doc']);
const STATIC_MIME_TYPES=Object.freeze({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.md':'text/markdown; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8','.map':'application/json; charset=utf-8'});
(function exposeConstants(global){const ns=global.LocalChatAI=global.LocalChatAI||{};ns.constants=Object.freeze({APP_VERSION,DEFAULT_SETTINGS_STAGE11,DEFAULT_SETTINGS,DEFAULT_GLOBAL_SYSTEM_PROMPT,DEFAULT_GLOBAL_DEFAULTS,DEFAULT_PERSONA,DEFAULT_AGENT_CONFIG,DEFAULT_AGENT,AGENT_BUILDER_SYSTEM_PROMPT,SOURCE_CONTEXT_MODES,MAX_FILE_CHARS,MAX_TOTAL_FILE_CHARS,MAX_OFFICE_PARSE_BYTES,MAX_FILES,MAX_PAYLOAD_CHARS,DEFAULT_CONTEXT_WINDOW_TOKENS,COMPACT_CAN_RATIO,COMPACT_RECOMMENDED_RATIO,COMPACT_CAN_NEW_TOKENS,COMPACT_RECOMMENDED_NEW_TOKENS,COMPACTION_SETTINGS_BOUNDS,DEFAULT_COMPACTION_SETTINGS,REQUEST_TIMEOUTS,MODEL_CATALOG_TTL_MS,SUPPORTED_TEXT_EXTENSIONS,SUPPORTED_CODE_EXTENSIONS,SUPPORTED_CODE_FILENAMES,SUPPORTED_OFFICE_EXTENSIONS,SUPPORTED_BINARY_DOC_EXTENSIONS,STATIC_MIME_TYPES,FILE_STORE,SEMANTICCHUNK_STORE,DOC_STORE,DOCSECTION_STORE,DOCINDEX_STORE,DOCLINK_STORE});})(typeof window!=='undefined'?window:globalThis);
