window.createTalk = function(dictation, send, toast) {
  const $ = id => document.getElementById(id);
  const panel=$('talkPanel'), status=$('talkStatus'), btn=$('talkButton'), provider=$('talkProvider'), enabled=$('talkEnabled');
  let epoch=0, audio=null, waiting=false, moving=false, speaking=false;
  const active=()=>!panel.hidden;
  enabled.checked=localStorage.getItem('talk.enabled')==='yes';
  provider.value=localStorage.getItem('talk.provider')||'local';
  enabled.onchange=()=>localStorage.setItem('talk.enabled',enabled.checked?'yes':'no');
  async function keyUI(){
    const p=provider.value;
    $('talkCloud').hidden=p==='local';
    $('talkKey').value='';
    if(p==='local')return;
    const saved=await Bridge.call('voice_has_key',{provider:p}).catch(()=>false);
    if(p===provider.value){
      $('talkKey').placeholder=saved?'Key saved on this device':'API key';
      $('talkForget').hidden=!saved;
    }
  }
  provider.onchange=()=>{localStorage.setItem('talk.provider',provider.value);keyUI()};
  keyUI();
  async function save(key){
    try{await Bridge.call('voice_key',{provider:provider.value,key});await keyUI();toast(key?'Voice key saved':'Voice key removed')}
    catch(e){toast(String(e),true)}
  }
  $('talkSave').onclick=()=>{if($('talkKey').value.trim())save($('talkKey').value.trim())};
  $('talkForget').onclick=()=>save('');
  function state(text){
    status.textContent=text;
    panel.classList.toggle('speaking',speaking);
    btn.textContent=waiting||speaking||moving?'Stop':dictation.active()?'Finish speaking':'Speak';
  }
  function stop(){
    epoch++;
    if(moving)Bridge.call('cursor_stop').catch(()=>{});
    if(waiting && !$('stopBtn').disabled)$('stopBtn').click();
    dictation.cancel();
    window.speechSynthesis?.cancel();
    if(audio){audio.pause();audio.onended?.();audio=null}
    speaking=moving=waiting=false;
    state('Ready');
  }
  function close(){stop();panel.hidden=true;$('micBtn').focus()}
  $('talkExit').onclick=close;
  window.addEventListener('keydown',e=>{
    if(active() && e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close()}
  },true);
  function local(text,id){
    return new Promise((resolve,reject)=>{
      if(!window.speechSynthesis)return reject();
      const utterance=new SpeechSynthesisUtterance(text);
      const voices=speechSynthesis.getVoices().filter(v=>v.localService);
      const lang=document.documentElement.lang;
      utterance.voice=voices.find(v=>v.lang.startsWith(lang)&&/david|mark|guy|george|stefan|mattias|erik|paul|pablo|male\b/i.test(v.name)&&!/female/i.test(v.name))||voices.find(v=>v.lang.startsWith(lang))||voices[0];
      if(!utterance.voice)return reject();
      utterance.pitch=1.08;utterance.rate=1;
      utterance.onstart=()=>{if(id===epoch){speaking=true;state('Speaking · Device voice')}};
      utterance.onend=resolve;utterance.onerror=reject;speechSynthesis.speak(utterance);
    });
  }
  async function speak(raw){
    const id=++epoch;
    const text=raw.replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g,'The code is in the chat.').replace(/[*#\x60]/g,'').trim();
    if(!text){state('Ready');return}
    const p=provider.value;
    speaking=true;state('Preparing speech');panel.classList.remove('speaking');
    try{
      const cloud=p!=='local' && await Bridge.call('voice_has_key',{provider:p});
      if(id!==epoch)return;
      if(!cloud)await local(text,id);
      else {
        let rest=text;
        while(rest && id===epoch){
          const chars=Array.from(rest);
          let n=Math.min(190,chars.length);
          if(chars.length>190){const space=chars.slice(0,n).lastIndexOf(' ');if(space>90)n=space}
          const part=chars.slice(0,n).join('');
          const data=await Bridge.call('voice_speak',{provider:p,text:part});
          if(id!==epoch)return;
          audio=new Audio('data:audio/wav;base64,'+data);
          await new Promise((resolve,reject)=>{
            audio.onplaying=()=>{if(id===epoch)state('Speaking · '+p)};
            audio.onended=resolve;audio.onerror=reject;audio.play().catch(reject);
          });
          panel.classList.remove('speaking');rest=chars.slice(n).join('').trim();
        }
      }
    }catch(e){
      if(id!==epoch)return;
      try{if(p==='local')throw e;toast('Cloud voice unavailable. Using device voice.');await local(text,id)}
      catch{if(id===epoch){speaking=false;state('No local voice available. See chat.');return}}
    }
    if(id===epoch){speaking=false;state('Ready')}
  }
  async function transcript(text){
    $('talkCaption').textContent=text;
    const match=text.toLowerCase().replace(/[.!?]+$/,'').match(/^(?:(?:hey|lantern|can you|please|could you)[, ]+)*move (?:the |my |your )?(?:cursor|mouse|pointer) (?:to )?(?:the )?(?:(left|right|up|down|center|centre)(?: (\d+) pixels?)?|(\d+)[, ]+(\d+))$/);
    if(match){
      const id=++epoch;moving=true;state('Moving cursor · Esc to stop');
      try{
        const ok=await Bridge.call('cursor_move',{direction:match[1]?.replace('centre','center')||'point',distance:Number(match[2]||200),x:Number(match[3]||0),y:Number(match[4]||0)});
        if(id===epoch){moving=false;state(ok?'Cursor moved':'Movement stopped')}
      }catch{if(id===epoch){moving=false;state('Could not move cursor')}}
      return;
    }
    if(!active())return;
    waiting=true;state('Working…');
    if(!await send(text,false)){waiting=false;close()}
  }
  function record(){
    if(waiting||speaking||moving){stop();return}
    dictation.toggle();
  }
  btn.onclick=record;
  $('micBtn').onclick=()=>{
    if(!enabled.checked || dictation.active())return dictation.toggle();
    speechSynthesis.getVoices();
    panel.hidden=false;$('talkCaption').textContent='';btn.focus();record();
  };
  return {active,transcript,recordState(phase){if(active()&&!waiting&&!moving&&!speaking)state(phase==='recording'?'Listening…':phase==='working'?'Transcribing…':phase?'Starting microphone…':'Ready')},
    reply(text){if(active()&&waiting){waiting=false;$('talkCaption').textContent=text;speak(text)}}};
};
