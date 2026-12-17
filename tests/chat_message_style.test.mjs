import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const styles=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
const marker='/* Conversation */';
assert.ok(styles.includes(marker),'Message styles are included in the application');
const css=styles.slice(styles.indexOf(marker));
const rule=selector=>{
  const index=css.indexOf(selector);
  assert.ok(index>=0,'Missing message style: '+selector);
  return css.slice(index,css.indexOf('}',index)+1);
};
assert.match(rule('#messageList .msg-user .bubble'),/background:/);
assert.match(rule('#messageList .msg-assistant .bubble'),/background:transparent/);
assert.match(rule('#messageList .msg-actions'),/opacity:1/);
assert.match(rule('#messageList .thinking-body'),/overflow:auto/);
assert.match(rule('#messageList .md'),/overflow-wrap:anywhere/);

{
  const {runBrowserAcceptanceSuite}=await import('./browser_harness.mjs');
  await runBrowserAcceptanceSuite('message reading styles',async({page})=>{
    await page.click('#closeSettingsBtn');
    await page.evaluate(`(() => {
      const chat=getCurrentChat();
      chat.messages.push({id:'style-user',role:'user',content:'Длинный текст '+('слово'.repeat(80)),createdAt:nowIso(),status:'complete'},
        {id:'style-assistant',role:'assistant',modelId:'test-model',content:'# Заголовок\\n\\nАбзац с **выделением** и ссылкой.\\n\\n'+String.fromCharCode(96).repeat(3)+'js\\n'+('longCode'.repeat(50))+'\\n'+String.fromCharCode(96).repeat(3),thinking:'Размышления\\n'.repeat(30),createdAt:nowIso(),status:'complete'});
      renderMessages();
    })()`);
    for(const width of [320,390,1280]){
      await page.setViewport({width,height:800,mobile:width<600});
      for(const theme of ['light','dark']){
        const result=await page.evaluate(`(() => {
          document.documentElement.dataset.theme=${JSON.stringify(theme)};
          const list=document.querySelector('#messageList'), user=list.querySelector('[data-message-id="style-user"]'),
            assistant=list.querySelector('[data-message-id="style-assistant"]');
          const actions=assistant.querySelector('.msg-actions'), body=assistant.querySelector('.bubble');
          return {width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
            user:getComputedStyle(user.querySelector('.bubble')).backgroundColor,
            assistant:getComputedStyle(body).backgroundColor,actions:getComputedStyle(actions).opacity,
            bodyWidth:body.getBoundingClientRect().width,listWidth:list.getBoundingClientRect().width,
            thinking:getComputedStyle(assistant.querySelector('.thinking-body')).overflowY};
        })()`);
        assert.ok(result.scroll<=result.width+1,theme+' page overflow at '+width);
        assert.ok(result.bodyWidth<=result.listWidth+1);
        assert.equal(result.actions,'1');
        assert.equal(result.thinking,'auto');
        assert.notEqual(result.user,result.assistant);
      }
    }
    return ['message colors, actions and scrolling'];
  });
}
