// The only thing displayed from the untrusted guest is a raster frame.
// Browser operations use a closed command vocabulary, never raw CDP from the page.
window.Preview = (() => {
  const $ = id => document.getElementById(id);
  const panel=$('preview'), area=$('chatArea'), toggle=$('openPreview'), files=$('pv-files');
  const stage=$('pv-stage'), image=$('pv-output'), cursor=$('pv-cursor'), log=$('pv-logs');
  const hover=$('pv-hover'), select=$('pv-select'), designBtn=$('pv-design');
  const designPanel=$('pv-design-panel'), designInput=$('pv-design-input'), designLabel=$('pv-design-label');
  const designPath=$('pv-design-path'), designStatus=$('pv-design-status'), undoBtn=$('pv-undo');
  const applyBtn=$('pv-design-apply'), tip=$('pv-design-tip');
  const t = key => I18N.t('pv.'+key);
  const call = (op,data={}) => Bridge.call('sandbox',{op,...data});
  // A lost desktop response must not strand the panel in its opening state.
  async function request(op,data){
    let timeout;
    try {
      return await Promise.race([call(op,data),new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(new Error(t('timeout'))),15000);
      })]);
    } finally {clearTimeout(timeout)}
  }
  let attachedPath='';
  let epoch=0, live=false, timer, size, lastLog='', pending=Promise.resolve();
  let design=false, selected=null, lastPath='', applying=false, hasUndo=false;
  let hoverAt=0, hoverTimer=0, hoverPoint=null, hoverSeq=0;
  const dock=$('designDock'), tag=$('pv-element'), projects=$('pv-projects');
  let feedbackTimer, sent=false;
  function notify(text){
    clearTimeout(feedbackTimer);
    $('pv-feedback').textContent=text;
    feedbackTimer=setTimeout(()=>$('pv-feedback').textContent='',3500);
  }
  function labels(){
    document.querySelectorAll('[data-pv-label]').forEach(el=>{
      el.title=t(el.dataset.pvLabel); el.setAttribute('aria-label',el.title);
    });
    image.setAttribute('aria-label',t('title'));
    designBtn.title=t('design'); designBtn.setAttribute('aria-label',designBtn.title);
    undoBtn.title=t('undo'); undoBtn.setAttribute('aria-label',undoBtn.title);
    designPanel.setAttribute('aria-label',t('design'));
    $('pv-design-input').setAttribute('aria-label',t('design_placeholder'));
    $('pv-design-cancel').textContent=t('design_cancel');
    applyBtn.textContent=t('design_apply');
    $('pv-design-close').setAttribute('aria-label',t('design_cancel'));
    designInput.placeholder=t('design_placeholder');
    document.querySelectorAll('[data-design-chip]').forEach(el=>{
      el.title=t('chip_'+el.dataset.designChip);
      el.setAttribute('aria-label',el.title);
    });
  }
  function message(text){
    $('pv-message').textContent=text;
    $('pv-placeholder').hidden=!text;
    designBtn.disabled=!!text;
    $('pv-back').disabled=!!text;
    if(!text) projects.replaceChildren();
    if(text){
      image.hidden=cursor.hidden=hover.hidden=select.hidden=true;
      designPanel.hidden=true;
    }
  }
  function error(e){ ++epoch;clearTimeout(timer);live=false; setDesign(false);message(e.message || String(e)); }
  function restore(){
    if(document.fullscreenElement===panel) document.exitFullscreen().catch(()=>{});
    panel.classList.remove('wide');syncDock();
  }
  function clearSelection(){
    selected=null; select.hidden=tag.hidden=designPanel.hidden=dock.hidden=true;
    hover.hidden=true;hoverPoint=null;++hoverSeq;
    tip.hidden=!design;
    applyBtn.disabled=true;
    designStatus.textContent=''; designInput.value='';
  }
  function setDesign(on){
    if(on&&!live) return;
    design=!!on;
    designBtn.setAttribute('aria-pressed',String(design));
    designBtn.classList.toggle('active',design);
    image.classList.toggle('designing',design);
    tip.hidden=!design;
    if(!design){
      hover.hidden=select.hidden=true;
      clearSelection();
    }
  }
  function close(){
    if(panel.hidden)return;
    sent=false;
    ++epoch; live=false; clearTimeout(timer); restore();
    setDesign(false);
    panel.hidden=true; toggle.setAttribute('aria-expanded','false');
    image.removeAttribute('src'); lastLog=log.textContent=''; $('pv-count').textContent='';
    attachedPath=lastPath=''; hasUndo=false; undoBtn.hidden=true;
    $('pv-path').textContent=$('pv-size').textContent=$('pv-feedback').textContent='';
    files.replaceChildren(); projects.replaceChildren();
    call('close').catch(()=>{});
  }
  function schedule(token,delay){
    if(token===epoch&&live)timer=setTimeout(()=>frame(token),delay);
  }
  async function frame(token){
    if(!live||token!==epoch)return;
    if(!image.hidden && (document.hidden||area.hidden||!stage.clientWidth))return schedule(token,300);
    try{
      const data=await request('frame',{width:stage.clientWidth||480,height:stage.clientHeight||640});
      if(token!==epoch)return;
      if(size && (size[0]!==data.size[0]||size[1]!==data.size[1])) {
        hover.hidden=select.hidden=tag.hidden=true;
      }
      size=data.size;
      if(lastPath&&data.path&&data.path!==lastPath&&design) clearSelection();
      lastPath=data.path;
      image.src='data:image/jpeg;base64,'+data.image;
      image.hidden=false; message('');
      tip.hidden=!design||!!selected;
      cursor.hidden=design||!data.cursor;
      if(data.cursor&&!design){
        cursor.style.left=100*data.cursor[0]/size[0]+'%';
        cursor.style.top=100*data.cursor[1]/size[1]+'%';
      }
      $('pv-path').textContent=data.path;
      $('pv-size').textContent=size.join(' × ');
      const text=data.logs.join('\n');
      if(text!==lastLog){
        lastLog=text;
        const stick=log.scrollTop+log.clientHeight>=log.scrollHeight-18;
        log.replaceChildren(...data.logs.map(line=>{
          const row=document.createElement('div');
          row.textContent=line;
          if(/error:|uncaught|blocked|missing /i.test(line))row.className='error';
          else if(/^warn/i.test(line))row.className='warning';
          return row;
        }));
        if(stick)log.scrollTop=log.scrollHeight;
        $('pv-count').textContent=data.logs.length || '';
        $('pv-count').classList.toggle('errors',/error:|uncaught|blocked|missing /i.test(text));
      }
      schedule(token,70);
    }catch(e){if(token===epoch)error(e)}
  }
  async function list(path){
    const token=epoch;
    const paths=await request('list');
    if(token!==epoch)return;
    if(path&&!paths.includes(path))paths.unshift(path);
    files.replaceChildren(new Option(t('choose'),''),...paths.map(p=>new Option(p,p)));
    files.value=path||'';
    files.options[0].disabled=true;
    files.title=path||t('choose');
    if(!path){
      projects.replaceChildren(...paths.map(p=>{
        const item=document.createElement('button');
        const parts=p.split('/');
        const name=document.createElement('strong');
        name.textContent=parts.pop();
        const folder=document.createElement('span');
        folder.textContent=parts.join('/');
        item.append(name,folder);item.title=p;item.onclick=()=>open(p);
        return item;
      }));
      message(paths.length?t('choose'):t('empty'));
    }
  }
  function show(){
    panel.hidden=false;toggle.setAttribute('aria-expanded','true');
  }
  function attach(path){
    if(live&&attachedPath===path)return;
    attachedPath=path;
    show();clearTimeout(timer);const token=++epoch;
    if(path!==files.value){undoBtn.hidden=true;hasUndo=false;setDesign(false)}
    live=true;message(t('opening'));
    if(path&&path!==lastPath) clearSelection();
    list(path).catch(()=>{});frame(token);
  }
  async function open(path){
    const token=++epoch;
    clearTimeout(timer);attachedPath='';live=false;sent=false;setDesign(false);undoBtn.hidden=true;hasUndo=false;
    projects.replaceChildren();message(t('opening'));
    try{
      await request('open',{path});
      if(epoch===token)attach(path);
    }catch(e){if(token===epoch)error(e)}
  }
  toggle.onclick=async()=>{
    if(!panel.hidden)return close();
    const token=++epoch;
    show();message(t('opening'));
    try{
      await list();
      if(epoch!==token||panel.hidden||live)return;
      message(files.length>1?t('choose'):t('empty'));
      if(files.length===2)open(files.options[1].value);
    }catch(e){if(epoch===token)error(e)}
  };
  files.onchange=()=>open(files.value);
  $('pv-close').onclick=close;
  $('pv-reload').onclick=async()=>{
    clearSelection();
    const token=epoch;
    try{
      if(live)await request('reload');
      else if(attachedPath)attach(attachedPath);
      else if(files.value)await open(files.value);
      else {message(t('opening'));await list()}
    }catch(e){if(token===epoch)error(e)}
  };
  $('pv-back').onclick=()=>{if(live)call('back').catch(error)};
  $('pv-expand').onclick=()=>{panel.classList.toggle('wide');syncDock()};
  document.addEventListener('fullscreenchange',syncDock);
  $('pv-full').onclick=()=>document.fullscreenElement?restore():panel.requestFullscreen().catch(()=>{panel.classList.add('wide');syncDock()});
  $('pv-console').onclick=()=>{
    log.hidden=!log.hidden;$('pv-clear').hidden=log.hidden;
    $('pv-console').setAttribute('aria-expanded',String(!log.hidden));log.scrollTop=log.scrollHeight;
  };
  $('pv-clear').onclick=()=>{if(live)call('clear').catch(error)};
  const grip=$('pv-grip');
  function resize(value){
    const vertical=getComputedStyle(area).flexDirection==='column';
    area.style.setProperty(vertical?'--pv-height':'--pv-width',value+'px');
  }
  grip.onpointerdown=e=>grip.setPointerCapture(e.pointerId);
  grip.onpointermove=e=>{
    if(!grip.hasPointerCapture(e.pointerId))return;
    const r=area.getBoundingClientRect();
    resize(getComputedStyle(area).flexDirection==='column'?r.bottom-e.clientY:r.right-e.clientX);
  };
  grip.onkeydown=e=>{
    if(!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    resize(getComputedStyle(area).flexDirection==='column'?panel.offsetHeight+(e.key==='ArrowUp'?24:-24):panel.offsetWidth+(e.key==='ArrowLeft'?24:-24));
  };
  // Serialize the user's key and button events. Coalesce only pointer motion.
  function input(kind,params){
    const token=epoch;
    if(!live||image.hidden)return;
    pending=pending.then(()=>token===epoch&&live?call('input',{kind,...params}):null)
      .catch(e=>{if(token===epoch)error(e)});
  }
  function point(e){
    const r=image.getBoundingClientRect();
    if(!size||!r.width||!r.height)return {x:0,y:0};
    return {x:Math.round((e.clientX-r.left)*size[0]/r.width),y:Math.round((e.clientY-r.top)*size[1]/r.height)};
  }
  // ---- design mode: element hover, selection, source context and prompt
  function screenBox(el,rect){
    if(!size||!rect)return;
    const sr=stage.getBoundingClientRect(),ir=image.getBoundingClientRect();
    el.style.left=(ir.left-sr.left+rect[0]*ir.width/size[0])+'px';
    el.style.top=(ir.top-sr.top+rect[1]*ir.height/size[1])+'px';
    el.style.width=Math.max(1,rect[2]*ir.width/size[0])+'px';
    el.style.height=Math.max(1,rect[3]*ir.height/size[1])+'px';
    el.hidden=false;
  }
  function describe(d){
    let s=d.tag||'element';
    if(d.id)s+='#'+d.id;
    if(d.classes&&d.classes.length)s+='.'+d.classes.slice(0,2).join('.');
    if(d.label)s+=' — '+d.label;
    return s;
  }
  async function sendHover(p){
    hoverAt=performance.now();
    const seq=++hoverSeq,token=epoch;
    try{
      const d=await call('design-hover',{x:p.x,y:p.y});
      if(seq!==hoverSeq||token!==epoch||!design)return;
      if(d&&d.rect){
        screenBox(hover,d.rect);
        if(!selected)annotate(d);
      }else {hover.hidden=true;if(!selected)tag.hidden=true}
    }catch(_){}
  }
  function designMove(e){
    const p=point(e);hoverPoint=p;
    const now=performance.now();
    if(now-hoverAt>55)sendHover(p);
    else if(!hoverTimer)hoverTimer=setTimeout(()=>{hoverTimer=0;if(hoverPoint)sendHover(hoverPoint)},55);
  }
  function annotate(d){
    const [x,y,w,h]=d.rect;
    tag.textContent=d.tag+'  '+Math.round(w)+' × '+Math.round(h);
    tag.hidden=false;
    const px=x*image.clientWidth/size[0],py=y*image.clientHeight/size[1];
    tag.style.left=Math.max(0,Math.min(px,stage.clientWidth-tag.offsetWidth))+'px';
    tag.style.top=Math.max(0,Math.min(py>=24?py-22:py+h*image.clientHeight/size[1]+2,stage.clientHeight-22))+'px';
  }
  function syncDock(){
    const floating=panel.classList.contains('wide')||document.fullscreenElement===panel;
    const host=floating?stage:dock;
    if(designPanel.parentNode!==host)host.append(designPanel);
    dock.hidden=!selected||floating;
    if(selected)placePanel(selected.rect);
  }
  function placePanel(rect){
    if(!size||!rect)return;
    designPanel.hidden=false;
    if(designPanel.parentNode===dock){designPanel.removeAttribute('style');return}
    const sr=stage.getBoundingClientRect(),ir=image.getBoundingClientRect();
    const sx=ir.width/size[0],sy=ir.height/size[1];
    const left=ir.left-sr.left+rect[0]*sx,top=ir.top-sr.top+rect[1]*sy;
    const width=rect[2]*sx,height=rect[3]*sy;
    const pw=designPanel.offsetWidth,ph=designPanel.offsetHeight;
    const min=6,maxX=Math.max(min,sr.width-pw-min),maxY=Math.max(min,sr.height-ph-min);
    let x=Math.min(Math.max(min,left+width/2-pw/2),maxX);
    let y=top+height+8;
    if(y>maxY){
      y=top-ph-8;
      if(y<min){
        // Prefer leaving the selected element visible beside the prompt.
        if(left+width+8+pw<=sr.width-min){x=left+width+8;y=Math.min(Math.max(min,top),maxY);}
        else if(left-pw-8>=min){x=left-pw-8;y=Math.min(Math.max(min,top),maxY);}
        else y=maxY;
      }
    }
    designPanel.style.left=x+'px';designPanel.style.top=y+'px';
  }
  async function pick(e){
    if(!design||applying)return;
    const p=point(e),token=epoch;
    try{
      const d=await call('design-pick',{x:p.x,y:p.y});
      if(token!==epoch||!design)return;
      if(!d||!d.rect){clearSelection();return}
      ++hoverSeq;hoverPoint=null;selected=d;
      tip.hidden=true;
      annotate(d);
      select.style.setProperty('--selection-radius',Math.min(32,parseFloat(d.styles?.borderRadius)||0)+'px');
      screenBox(select,d.rect);hover.hidden=true;
      designLabel.textContent=d.label||d.id||d.tag;
      designLabel.title=describe(d);
      $('pv-dim').textContent=d.tag;
      const rgb=(d.styles?.color||'').match(/\d+/g);
      if(rgb?.length>=3)$('pv-color').value='#'+rgb.slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
      const src=d.source||{};
      designPath.textContent=src.path?(src.path+(src.line?':'+src.line:'')):'';
      designPath.title=designPath.textContent;
      designStatus.textContent=src.note||'';
      designInput.value='';
      syncDock();updateApply();designInput.focus({preventScroll:true});
    }catch(err){if(token===epoch)notify(err.message||String(err))}
  }
  function contextFor(d,instruction){
    const src=d.source||{};
    const styles=Object.entries(d.styles||{}).map(([k,v])=>k+': '+v).join('; ');
    const css=(src.css||[]).map(c=>c.path+':'+c.line+'\n'+c.rule).join('\n\n');
    const parts=[
      'Design mode request from the live preview.',
      'Instruction: '+instruction,
      'Reply with one write_file tool block containing the complete updated file. Edit the real source file; never reply with only a description, snippet or preview click. If a file below is marked truncated, read_file it first.',
      'Page: '+(src.path||lastPath||''),
      'Selected element: '+describe(d),
      'Selector: '+(d.selector||''),
      'Source location: '+(src.path||'')+(src.line?':'+src.line:''),
      'Element HTML:\n'+(d.html||''),
      'Text: '+(d.text||''),
      'Parent: '+(d.parent||''),
      'Computed styles: '+styles,
    ];
    if(src.content)parts.push('Page file'+(src.complete?'':' (truncated)')+':\n'+src.content);
    else if(src.snippet)parts.push('Surrounding source:\n'+src.snippet);
    if(src.note)parts.push(src.note);
    if(css)parts.push('Matched style rules:\n'+css);
    for(const sheet of src.styles||[])parts.push('Stylesheet '+sheet.path+(sheet.complete?'':' (truncated)')+':\n'+sheet.content);
    parts.push('Change only what the instruction asks for. Keep the rest of each file unchanged. The preview reloads after write_file.');
    return parts.filter(Boolean).join('\n\n');
  }
  function updateApply(){
    applyBtn.disabled=applying||!designInput.value.trim();
  }
  designInput.oninput=updateApply;
  async function apply(){
    if(!selected||applying)return;
    if(sent){designStatus.textContent=t('design_busy');return}
    const instruction=designInput.value.trim();
    if(!instruction){designInput.focus();return}
    if(!window.LanternDesign||!window.LanternDesign.apply){designStatus.textContent=t('design_unavailable');return}
    applying=true;applyBtn.disabled=true;designStatus.textContent=t('design_applying');
    const d=selected,src=d.source||{};
    try{
      const ok=await window.LanternDesign.apply({instruction,context:contextFor(d,instruction),files:src.path?[src.path]:[]});
      if(ok){
        sent=true;setDesign(false);restore();notify(t('design_applying'));
      }
      else designStatus.textContent=t('design_failed');
    }catch(e){designStatus.textContent=(e&&e.message)||String(e)}
    applying=false;updateApply();
  }
  async function undo(){
    if(applying)return;
    if(window.LanternDesign&&window.LanternDesign.isBusy&&window.LanternDesign.isBusy()){
      notify(t('design_busy'));return;
    }
    try{
      const r=await call('design-undo');
      hasUndo=false;undoBtn.hidden=true;
      notify(r?.errors?.[0]||t('design_undone'));
      clearSelection();
    }catch(e){notify(e.message||String(e))}
  }
  function designChatEnd(changed){
    if(!sent)return;
    sent=false;
    if(!panel.hidden){
      hasUndo=!!changed;undoBtn.hidden=!hasUndo;notify(t(changed?'design_done':'unchanged'));
    }
  }
  designBtn.onclick=()=>setDesign(!design);
  $('pv-undo').onclick=undo;
  $('pv-design-close').onclick=()=>{clearSelection();designInput.blur()};
  $('pv-design-cancel').onclick=()=>{clearSelection();designInput.blur()};
  applyBtn.onclick=apply;
  document.querySelectorAll('[data-design-chip]').forEach(el=>{
    el.onclick=()=>{
      const chip=el.dataset.designChip;
      if(chip==='color'){$('pv-color').click();return}
      const text=t('suggest_'+chip);
      const old=designInput.value.trim();
      designInput.value=old?old+'\n'+text:text;
      updateApply();designInput.focus();
    };
  });
  $('pv-color').onchange=e=>{
    const old=designInput.value.trim();
    designInput.value=(old?old+'\n':'')+t('suggest_color')+e.target.value;
    updateApply();designInput.focus();
  };
  designInput.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clearSelection();designInput.blur();return}
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();apply()}
  };
  designPanel.onpointerenter=()=>{hover.hidden=true};
  image.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();image.focus();
    if(design){pick(e);return}
    image.setPointerCapture(e.pointerId);input('down',point(e));
  };
  image.onpointerup=image.onpointercancel=e=>{if(e.button===0&&!design)input('up',point(e))};
  let moving=false;
  image.onpointermove=e=>{
    if(design){designMove(e);return}
    if(moving)return;
    moving=true;input('move',{...point(e),held:!!(e.buttons&1)});
    pending.finally(()=>{moving=false});
  };
  image.onpointerleave=()=>{hover.hidden=true;hoverPoint=null;++hoverSeq;if(!selected)tag.hidden=true};
  image.onwheel=e=>{e.preventDefault();if(design)tag.hidden=hover.hidden=select.hidden=true;input('scroll',{...point(e),dy:e.deltaY*(e.deltaMode===1?16:1)})};
  image.onkeydown=image.onkeyup=e=>{
    if(design){if(e.key==='Escape'){e.preventDefault();setDesign(false)}return}
    if(e.key==='Escape'){if(panel.classList.contains('wide'))restore();else image.blur();return}
    if(e.ctrlKey||e.metaKey||e.altKey||/^F\d+$/.test(e.key))return;
    e.preventDefault();e.stopPropagation();
    input(e.type,{text:e.key,code:e.code,shift:e.shiftKey});
  };
  image.onpaste=e=>{if(design)return;e.preventDefault();input('type',{text:e.clipboardData.getData('text/plain').slice(0,2000)})};
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||panel.hidden)return;
    if(selected){clearSelection();return}
    if(design){setDesign(false);return}
    restore();
  });
  return {attach,close,labels,restore,designChatEnd};
})();
