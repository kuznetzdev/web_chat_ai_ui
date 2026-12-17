import assert from 'node:assert/strict';
import {runBrowserAcceptanceSuite} from './browser_harness.mjs';

await runBrowserAcceptanceSuite('chat and composer layout', async ({page}) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor('!document.querySelector("main").inert');
  for (const width of [320,390,768,1280]) {
    await page.setViewport({width,height:800,mobile:width<800});
    for (const theme of ['dark','light']) {
      await page.evaluate(`document.documentElement.dataset.theme='${theme}'`);
      await page.fill('#messageInput','Вопрос по документу');
      await page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const layout = await page.evaluate(`(() => {
        const rect = s => document.querySelector(s).getBoundingClientRect();
        const overlap = (a,b) => a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom;
        const labels=['#contextWindowTokens','.composer-thinking span','#thinkingStatus','.composer-tools-menu>summary'].map(rect).filter(r=>r.width&&r.height);
        const buttons=[...document.querySelectorAll('.quick-btn')].map(b=>b.getBoundingClientRect());
        return {
          collision:labels.some((a,i)=>labels.slice(i+1).some(b=>overlap(a,b))),
          contained:labels.every(a=>a.left>=0 && a.right<=innerWidth+1) && rect('#composerBox').right<=innerWidth+1,
          prompts:buttons.every((a,i)=>a.height>=40 && a.right<=innerWidth && (!i || a.top>=buttons[i-1].bottom+5 || a.left>=buttons[i-1].right+5)),
        };
      })()`);
      assert.deepEqual(layout,{collision:false,contained:true,prompts:true},theme+' '+width);
      if (width<=768) {
        const header = await page.evaluate(`(() => {
          const rect = sel => document.querySelector(sel).getBoundingClientRect();
          const model=rect('#topModelSearchInput'), title=rect('#currentChatTitle');
          return {
            stacked:title.top>=0 && title.height>0 && title.bottom <= model.top+1 && Math.abs(title.left-model.left)<12,
            aligned:['#openSidebarBtn','#themeBtn','#quickConnectionBtn','#commandMenuBtn'].every(sel=>{
              const r=rect(sel);
              return r.width>=44 && r.height>=44 && Math.abs(r.top-rect('#openSidebarBtn').top)<3;
            })
          };
        })()`);
        assert.deepEqual(header,{stacked:true,aligned:true},'single mobile header at '+width);
      } else {
        const target=await page.evaluate(`(() => {
          const button=document.querySelector('#quickConnectionBtn').getBoundingClientRect();
          const model=document.querySelector('#topModelSearchInput').getBoundingClientRect();
          return button.height >= (matchMedia('(any-pointer:coarse)').matches ? 44 : 24) && button.bottom<=model.top+1;
        })()`);
        assert.ok(target,'connection and model have separate, accessible targets');
      }
    }
  }
  await page.connection.send('Emulation.setTouchEmulationEnabled',{enabled:true},page.sessionId);
  await page.waitFor("matchMedia('(any-pointer:coarse)').matches");
  const touch=await page.evaluate(`(() => {
    const connection=document.querySelector('#quickConnectionBtn').getBoundingClientRect();
    const model=document.querySelector('#topModelSearchInput').getBoundingClientRect();
    return connection.height>=44 && model.height>=44 && connection.bottom<=model.top+1;
  })()`);
  assert.ok(touch,'wide touchscreen has two independent 44px controls');
  return ['composer labels never overlap','quick prompts have room in both themes','compact title and accessible header controls','wide touchscreen'];
});
