'use strict';
// app_view_stream_blocks.js - streaming markdown block copy helpers

(function exposeStreamBlocks(global){
  const ns=global.LocalChatAI=global.LocalChatAI||{};
  const buttonText=new WeakMap();
  const COPY_LABEL='\u041a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c \u0431\u043b\u043e\u043a';

  function isPlainTail(node){
    return Boolean(node?.matches?.('[data-stream-plain-tail]')||node?.querySelector?.('[data-stream-plain-tail]'));
  }

  function hasStableBoundary(raw){
    const text=String(raw||'');
    if(/(?:\r?\n){2,}\s*$/.test(text))return true;
    const lines=text.replace(/\s+$/,'').split(/\r?\n/);
    const last=lines.at(-1)||'';
    if(!/^```[ \t]*$/.test(last))return false;
    return (text.match(/^```/gm)||[]).length%2===0;
  }

  function clearExisting(root){
    root.querySelectorAll('[data-copy-stream-block]').forEach((button)=>button.remove());
    root.querySelectorAll('[data-stream-block-stable]').forEach((node)=>{
      node.classList.remove('stream-copy-block');
      node.removeAttribute('data-stream-block-stable');
    });
  }

  function textForNode(node){
    const pre=node.matches?.('.code-block')?node.querySelector('pre'):null;
    return String((pre||node).textContent||'').trim();
  }

  function attachButton(node,index){
    const text=textForNode(node);
    if(!text)return;
    const button=document.createElement('button');
    button.type='button';
    button.className='stream-block-copy';
    button.dataset.copyStreamBlock=String(index);
    button.textContent=COPY_LABEL;
    button.setAttribute('aria-label',COPY_LABEL);
    buttonText.set(button,text);
    node.classList.add('stream-copy-block');
    node.dataset.streamBlockStable='1';
    const codeBar=node.matches?.('.code-block')?node.querySelector(':scope > .code-bar'):null;
    if(codeBar)codeBar.appendChild(button);
    else node.prepend(button);
  }

  function stableNodes(root,raw){
    const all=Array.from(root?.children||[]);
    const children=all.filter((node)=>!isPlainTail(node));
    if(!children.length)return [];
    if(all.some(isPlainTail))return children;
    if(!hasStableBoundary(raw))return children.slice(0,-1);
    return children;
  }

  function enhance(root,raw){
    if(!root)return;
    clearExisting(root);
    stableNodes(root,raw).forEach(attachButton);
  }

  function copyTextForButton(button){
    return buttonText.get(button)||'';
  }

  ns.viewStreamBlocks=Object.freeze({enhance,copyTextForButton});
})(typeof window!=='undefined'?window:globalThis);
