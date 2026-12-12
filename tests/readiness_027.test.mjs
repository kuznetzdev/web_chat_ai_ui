import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../src/app_readiness.js',import.meta.url),'utf8');
function setup({profiles=[{id:'p'}],chat={id:'c'},connection={profileId:'p',baseUrl:'https://example.test/v1',authMode:'bearer',apiKey:'key',modelId:'model'},loading=false}={}){
  const element={hidden:true,dataset:{},replaceChildren(...children){this.children=children},children:[]};
  const context={state:{profiles,storage:{loading}},getCurrentChat:()=>chat,resolveRequestConnection:()=>connection,document:{getElementById:()=>element,createElement:()=>({className:'',textContent:'',addEventListener(type,fn){this.click=fn}})},chooseQuickConnection(){context.action='choose'},openSettings(){context.action='settings'},dom:{}};
  vm.createContext(context);vm.runInContext(source,context);return {context,element};
}
test('готовое подключение не занимает место',()=>{const {context,element}=setup();context.renderChatReadiness();assert.equal(element.hidden,true)});
test('предлагает настроить первый профиль',()=>{const {context,element}=setup({profiles:[]});context.renderChatReadiness();assert.match(element.children[0].textContent,/подключени/i);element.children[1].click();assert.equal(context.action,'settings')});
test('предлагает подтвердить измененного получателя',()=>{const {context,element}=setup({connection:{connectionError:'Адрес или учетные данные подключения изменены.'}});context.renderChatReadiness();assert.match(element.children[0].textContent,/измен/i);element.children[1].click();assert.equal(context.action,'choose')});
test('показывает отсутствие ключа и модели',()=>{for(const connection of [{profileId:'p',baseUrl:'x',authMode:'bearer',apiKey:'',modelId:'m'},{profileId:'p',baseUrl:'x',authMode:'none',modelId:''}]){const {context,element}=setup({connection});context.renderChatReadiness();assert.equal(element.hidden,false);element.children[1].click();assert.equal(context.action,'settings')}});
test('скрывает подсказку во время загрузки или без чата',()=>{for(const options of [{loading:true},{chat:null}]){const {context,element}=setup(options);context.renderChatReadiness();assert.equal(element.hidden,true)}});
