'use strict';
// app_view_stream_blocks.js - streaming markdown block copy helpers

(function exposeStreamBlocks(global){
  const ns=global.LocalChatAI=global.LocalChatAI||{};
  const buttonText=new WeakMap();
  const COPY_LABEL='\u041a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c \u0431\u043b\u043e\u043a';
  const MIN_STABLE_BLOCK_CHARS=140;
  const MIN_STABLE_BLOCK_LINES=2;
  const MIN_STABLE_SINGLE_LINE_CHARS=260;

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

  function clearExisting(root,keep){
    root.querySelectorAll('[data-stream-block-stable]').forEach((node)=>{
      if(keep.has(node))return;
      node.querySelectorAll(':scope > [data-copy-stream-block],:scope > .code-bar [data-copy-stream-block]').forEach((button)=>button.remove());
      node.classList.remove('stream-copy-block');
      node.removeAttribute('data-stream-block-stable');
    });
  }

  function textForNode(node){
    const pre=node.matches?.('.code-block')?node.querySelector('pre'):null;
    if(pre)return String(pre.textContent||'').trim();
    const clone=node.cloneNode(true);
    clone.querySelectorAll?.('br').forEach((br)=>br.replaceWith('\n'));
    return String(clone.textContent||'').trim();
  }

  function textForGroup(nodes){
    return nodes.map(textForNode).filter(Boolean).join('\n\n').trim();
  }

  function isHeading(node){
    return /^H[1-6]$/.test(String(node?.tagName||''));
  }

  function isStructuredBlock(node){
    return Boolean(node?.matches?.('ul,ol,blockquote,.md-table-wrap,table,.code-block'));
  }

  function isLargeStableGroup(nodes){
    const text=textForGroup(nodes);
    if(text.length<MIN_STABLE_BLOCK_CHARS)return false;
    const lines=text.split(/\r?\n/).map((line)=>line.trim()).filter(Boolean);
    return lines.length>=MIN_STABLE_BLOCK_LINES||text.length>=MIN_STABLE_SINGLE_LINE_CHARS||nodes.some(isStructuredBlock);
  }

  function addIfLarge(groups,nodes){
    if(nodes.length&&isLargeStableGroup(nodes))groups.push(nodes.slice());
  }

  function looseGroups(nodes){
    const groups=[];
    let pending=[];
    nodes.forEach((node)=>{
      pending.push(node);
      if(isLargeStableGroup([node])||isLargeStableGroup(pending)){
        groups.push(pending.slice());
        pending=[];
      }
    });
    if(!pending.length)return groups;
    if(groups.length){
      groups[groups.length-1]=groups.at(-1).concat(pending);
      return groups;
    }
    addIfLarge(groups,pending);
    return groups;
  }

  function headingGroups(nodes){
    const groups=[];
    let current=[];
    let preface=[];
    nodes.forEach((node)=>{
      if(isHeading(node)){
        addIfLarge(groups,current);
        if(!current.length&&preface.length){
          groups.push(...looseGroups(preface));
          preface=[];
        }
        current=[node];
        return;
      }
      if(current.length)current.push(node);
      else preface.push(node);
    });
    addIfLarge(groups,current);
    if(preface.length)groups.push(...looseGroups(preface));
    return groups;
  }

  function attachButton(nodes,index){
    const node=nodes[0];
    if(node.matches?.('.code-block'))return;
    const text=textForGroup(nodes);
    if(!text)return;
    const existing=node.querySelector(':scope > [data-copy-stream-block]');
    if(existing){buttonText.set(existing,text);return}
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

  function stableGroups(root,raw){
    const nodes=stableNodes(root,raw);
    if(!nodes.length)return [];
    if(nodes.some(isHeading))return headingGroups(nodes);
    return looseGroups(nodes);
  }

  function enhance(root,raw){
    if(!root)return;
    const groups=stableGroups(root,raw).filter((nodes)=>!nodes[0]?.matches?.('.code-block'));
    const stable=new Set(groups.map((nodes)=>nodes[0]));
    clearExisting(root,stable);
    groups.forEach(attachButton);
  }

  function copyTextForButton(button){
    return buttonText.get(button)||'';
  }

  ns.viewStreamBlocks=Object.freeze({enhance,copyTextForButton});
})(typeof window!=='undefined'?window:globalThis);
