/* Shared rich-text format for the festival notice editor and public notice list.
   The existing posts.body text column stores legacy plain text or versioned, sanitized HTML. */
(function () {
  'use strict';
  const PREFIX = '<!--ewha-rich-text:v1-->';
  const TAGS = new Set(['DIV','P','SPAN','BR','B','STRONG','I','EM','U','S','STRIKE','DEL','UL','OL','LI','BLOCKQUOTE','FONT']);
  const DROP = new Set(['SCRIPT','STYLE','IFRAME','FRAME','OBJECT','EMBED','SVG','MATH','IMG','LINK','META','BASE','FORM','INPUT','TEXTAREA','BUTTON','VIDEO','AUDIO','SOURCE','PICTURE','CANVAS','NOSCRIPT','TEMPLATE']);
  const FONTS = new Map([['pretendard','Pretendard'],['ehwa','EHWA'],['sans-serif','sans-serif'],['serif','serif'],['monospace','monospace'],['paperlogy','Paperlogy'],['sbaggro','SBAggro'],['freesentation','Freesentation'],['nanumsquare','NanumSquare'],['nanum myeongjo','Nanum Myeongjo'],['nanum gothic','Nanum Gothic'],['nanumsquareround','NanumSquareRound'],['noto sans kr','Noto Sans KR'],['source han sans vf variable','Source Han Sans VF Variable']]);
  const MEDIA_BUCKET = 'notice-media';
  const MEDIA_PATTERN = /^notices\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif|mp4|webm)$/;
  function mediaType(path) {
    const match = String(path || '').match(MEDIA_PATTERN);
    return !match ? '' : ['mp4','webm'].includes(match[1]) ? 'video' : 'img';
  }
  function mediaElement(path, type, alt = '') {
    if (mediaType(path) !== type) return null;
    const node = document.createElement(type);
    node.setAttribute('data-media-path', path);
    if (type === 'img') {node.alt=String(alt || '공지 첨부 사진').slice(0,160);node.loading='lazy';node.decoding='async';}
    else {node.controls=true;node.playsInline=true;node.preload='metadata';}
    return node;
  }
  async function hydrateMedia(target, sign, origin) {
    if (!sign) return;
    await Promise.all(Array.from(target.querySelectorAll('img[data-media-path],video[data-media-path]')).map(async node => {
      const path=node.getAttribute('data-media-path');
      if (!mediaType(path) || node.hasAttribute('src') || node.dataset.mediaStatus==='loading') return;
      node.dataset.mediaStatus='loading';
      try {
        const raw=await sign(path);
        const url=new URL(raw);
        if (url.protocol!=='https:' || url.origin!==origin || url.pathname!==`/storage/v1/object/sign/${MEDIA_BUCKET}/${path}`) throw Error('Invalid media URL');
        if (target.contains(node)) {node.src=url.href;node.dataset.mediaStatus='ready';}
      } catch (_) {
        if (target.contains(node)) {node.dataset.mediaStatus='error';node.title='첨부 파일을 불러올 수 없습니다.';}
      }
    }));
  }
  const BLOCKS = 'p,div,li,blockquote';
  const ZW = '\u200B';
  const px = (value, min, max) => {
    const m = String(value).trim().match(/^(-?\d+(?:\.\d+)?)px$/i);
    if (!m) return '';
    const n = Number(m[1]);
    return n >= min && n <= max ? n + 'px' : '';
  };
  function fontName(value) {
    return FONTS.get(String(value).trim().replace(/^['"]|['"]$/g,'').toLowerCase()) || '';
  }
  function color(value) {
    const s = String(value).trim().toLowerCase();
    return /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,%\s+-]+\)|transparent|black|white|red|green|blue|yellow|gray|grey)$/.test(s) ? s : '';
  }
  function cleanLineHeight(value) {
    const s = String(value).trim();
    const n = Number(s);
    return /^\d+(?:\.\d+)?$/.test(s) && n >= 1 && n <= 3 ? String(n) : '';
  }
  function copySafeStyle(source, target) {
    const st = source.style;
    if (!st) return;
    const face = fontName(st.fontFamily || (source.tagName === 'FONT' ? source.getAttribute('face') : ''));
    const size = px(st.fontSize, 10, 48);
    const fg = color(st.color || (source.tagName === 'FONT' ? source.getAttribute('color') : ''));
    const bg = color(st.backgroundColor);
    const ls = px(st.letterSpacing, -2, 6);
    const lh = cleanLineHeight(st.lineHeight);
    const fw = /^(?:normal|bold|[1-9]00)$/.test(st.fontWeight) ? st.fontWeight : '';
    const fi = /^(?:normal|italic)$/.test(st.fontStyle) ? st.fontStyle : '';
    const decoration = st.textDecorationLine || st.textDecoration;
    const td = decoration === 'none' ? 'none' : ['underline','line-through'].filter(value=>String(decoration).split(/\s+/).includes(value)).join(' ');
    const props = {fontFamily:face,fontSize:size,color:fg,backgroundColor:bg,letterSpacing:ls,lineHeight:lh,fontWeight:fw,fontStyle:fi,textDecorationLine:td};
    Object.entries(props).forEach(([k,v]) => {if(v) target.style[k] = v;});
    if (!size && source.tagName === 'FONT') {
      const sizes = {1:12,2:14,3:16,4:18,5:24,6:32,7:36};
      const legacy = sizes[source.getAttribute('size')];
      if (legacy) target.style.fontSize = legacy+'px';
    }
  }
  function sanitize(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html ?? '');
    const result = document.createDocumentFragment();
    function walk(node, destination, depth) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = (node.nodeValue || '').replace(/\u200B/g,'');
        if (value) destination.append(document.createTextNode(value));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toUpperCase();
      // Only our own validated Storage object references are allowed; never retain arbitrary src, event handlers or external embeds.
      if (tag === 'IMG' || tag === 'VIDEO') {
        const media=mediaElement(node.getAttribute('data-media-path'),tag.toLowerCase(),node.getAttribute('alt'));
        if (media) destination.append(media);
        return;
      }
      if (DROP.has(tag)) return;
      if (depth > 80) {destination.append(document.createTextNode(node.textContent || ''));return;}
      if (!TAGS.has(tag)) {
        Array.from(node.childNodes).forEach(child => walk(child,destination,depth+1));
        return;
      }
      const output = document.createElement(tag === 'FONT' ? 'span' : tag.toLowerCase());
      copySafeStyle(node,output);
      Array.from(node.childNodes).forEach(child => walk(child,output,depth+1));
      if (tag === 'SPAN' || tag === 'FONT') {
        if (!output.getAttribute('style')) {
          destination.append(...Array.from(output.childNodes));
          return;
        }
      }
      destination.append(output);
    }
    Array.from(template.content.childNodes).forEach(child => walk(child,result,0));
    return result;
  }
  function render(target, value) {
    const raw = String(value ?? '');
    target.replaceChildren();
    if (raw.startsWith(PREFIX)) target.append(sanitize(raw.slice(PREFIX.length)));
    else target.textContent = raw;
  }
  function serialize(editable) {
    const result = document.createElement('div');
    result.append(sanitize(editable.innerHTML));
    const text = result.textContent || '';
    if (!text.trim() && !result.querySelector('[data-media-path]')) return '';
    if (!result.children.length && !text.startsWith(PREFIX)) return text;
    return PREFIX + result.innerHTML;
  }
  function editor(editable, toolbar, sign, origin) {
    let saved = null;
    const sel = () => window.getSelection();
    function inside(node) {return node === editable || !!node && editable.contains(node);}
    function valid(range) {
      return !!range && inside(range.startContainer) && inside(range.endContainer);
    }
    function saveSelection() {
      const s = sel();
      if (s && s.rangeCount && valid(s.getRangeAt(0))) {
        saved = s.getRangeAt(0).cloneRange();
        toolbar.querySelectorAll('button[data-command]').forEach(button => {
          try {button.setAttribute('aria-pressed',String(document.queryCommandState(button.dataset.command)));}
          catch (_) {}
        });
      }
    }
    function restore() {
      const s = sel();
      let range = valid(saved) ? saved.cloneRange() : document.createRange();
      if (!valid(saved)) {range.selectNodeContents(editable);range.collapse(false);}
      editable.focus({preventScroll:true});
      s.removeAllRanges();s.addRange(range);
      return range;
    }
    function setRange(range) {
      const s = sel();s.removeAllRanges();s.addRange(range);saved=range.cloneRange();
      saveSelection();
    }
    function applyInline(styles) {
      const range = restore();
      if (range.collapsed) {
        const span = document.createElement('span');
        Object.assign(span.style,styles);
        const node = document.createTextNode(ZW);span.append(node);range.insertNode(span);
        range.setStart(node,1);range.collapse(true);setRange(range);
      } else {
        const fragment = range.extractContents();
        const walker = document.createTreeWalker(fragment,NodeFilter.SHOW_TEXT);
        const texts = [];
        while (walker.nextNode()) if (walker.currentNode.nodeValue) texts.push(walker.currentNode);
        for (const node of texts) {
          const span = document.createElement('span');Object.assign(span.style,styles);
          node.parentNode.insertBefore(span,node);span.append(node);
        }
        const first = fragment.firstChild,last = fragment.lastChild;
        if (!first || !last) return;
        range.insertNode(fragment);range.setStartBefore(first);range.setEndAfter(last);setRange(range);
      }
      editable.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function command(name, value, fallback) {
      restore();
      let ok = false;
      try {document.execCommand('styleWithCSS',false,true);ok=document.execCommand(name,false,value ?? null);}
      catch (_) {}
      if (!ok && fallback) applyInline(fallback);
      saveSelection();
    }
    function applyLineHeight(value) {
      const lh=cleanLineHeight(value);
      if (!lh) return;
      restore();
      // Convert direct text into editable paragraphs so line spacing actually changes the line boxes.
      try {document.execCommand('formatBlock',false,'p');} catch (_) {}
      saveSelection();
      const s=sel();
      const range=s && s.rangeCount ? s.getRangeAt(0) : null;
      if (!valid(range)) {applyInline({lineHeight:lh});return;}
      let blocks;
      if (range.collapsed) {
        const node=range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
        const block=node.closest(BLOCKS);
        blocks=block && block !== editable && editable.contains(block) ? [block] : [];
      } else {
        blocks=Array.from(editable.querySelectorAll(BLOCKS)).filter(block => {
          try {return range.intersectsNode(block) && !block.querySelector(BLOCKS);}
          catch (_) {return false;}
        });
      }
      if (!blocks.length) {applyInline({lineHeight:lh});return;}
      blocks.forEach(block => {block.style.lineHeight=lh;});
      editable.dispatchEvent(new Event('input',{bubbles:true}));saveSelection();
    }
    document.addEventListener('selectionchange',saveSelection);
    editable.addEventListener('focus',saveSelection);
    editable.addEventListener('input',saveSelection);
    editable.addEventListener('mouseup',saveSelection);
    editable.addEventListener('keyup',saveSelection);
    // Preserve a selected range when clicking toolbar buttons.
    toolbar.querySelectorAll('button').forEach(button => button.addEventListener('mousedown',e=>e.preventDefault()));
    toolbar.querySelectorAll('button[data-command]').forEach(button => button.addEventListener('click',()=>{
      command(button.dataset.command);
    }));
    toolbar.querySelectorAll('select[data-format]').forEach(select => select.addEventListener('change',()=>{
      const value=select.value;
      if (!value) return;
      switch(select.dataset.format) {
        case 'font': {
          const face=fontName(value);
          if(face) command('fontName',face,{fontFamily:face});
          break;
        }
        case 'size': {
          const size=px(value,10,48);if(size) applyInline({fontSize:size});break;
        }
        case 'spacing': {
          const spacing=px(value,-2,6);if(spacing) applyInline({letterSpacing:spacing});break;
        }
        case 'line':applyLineHeight(value);break;
      }
      select.value='';
    }));
    function applyColor(input) {
      const value=color(input.value);
      if (!value) return;
      if(input.dataset.format === 'text-color') command('foreColor',value,{color:value});
      else command('hiliteColor',value,{backgroundColor:value});
    }
    toolbar.querySelectorAll('input[type=color]').forEach(input=>input.addEventListener('change',()=>applyColor(input)));
    toolbar.querySelectorAll('button[data-apply-color]').forEach(button=>button.addEventListener('click',()=>{
      const input=document.getElementById(button.dataset.applyColor);if(input) applyColor(input);
    }));
    toolbar.querySelector('[data-clear-background]')?.addEventListener('click',()=>command('hiliteColor','transparent',{backgroundColor:'transparent'}));
    function decorateMedia(node) {
      const wrapper=document.createElement('span');
      wrapper.className='editor-media';wrapper.contentEditable='false';
      const remove=document.createElement('button');remove.type='button';remove.className='secondary media-remove';remove.textContent='첨부 제거';
      remove.addEventListener('mousedown',event=>event.preventDefault());
      remove.addEventListener('click',()=>{wrapper.remove();saved=null;editable.focus();editable.dispatchEvent(new Event('input',{bubbles:true}));});
      node.replaceWith(wrapper);wrapper.append(node,remove);
      return wrapper;
    }
    function insertMedia(path, type, alt) {
      const node=mediaElement(path,type,alt);
      if (!node) return;
      const range=restore();range.collapse(false);
      range.insertNode(node);const wrapper=decorateMedia(node);
      const spacer=document.createTextNode(ZW);wrapper.after(spacer);
      range.setStartAfter(spacer);range.collapse(true);setRange(range);
      editable.dispatchEvent(new Event('input',{bubbles:true}));
      hydrateMedia(editable,sign,origin);
    }
    // Paste text only (drop active tags, images and external HTML before they enter the editor).
    editable.addEventListener('paste',event=>{
      event.preventDefault();
      const text=event.clipboardData?.getData('text/plain') || '';
      if(!text) return;
      restore();
      if (!document.execCommand('insertText',false,text)) {
        const range=restore();range.deleteContents();const node=document.createTextNode(text);range.insertNode(node);
        range.setStartAfter(node);range.collapse(true);setRange(range);
      }
      saveSelection();
    });
    editable.addEventListener('drop',event=>event.preventDefault());
    return {
      setValue(value) {saved=null;render(editable,value);editable.querySelectorAll('[data-media-path]').forEach(decorateMedia);hydrateMedia(editable,sign,origin);toolbar.querySelectorAll('button[data-command]').forEach(b=>b.setAttribute('aria-pressed','false'));},
      getValue() {return serialize(editable);},
      insertMedia
    };
  }
  window.EwhaRichText = Object.freeze({render,serialize,editor,hydrateMedia,MEDIA_BUCKET});
})();
