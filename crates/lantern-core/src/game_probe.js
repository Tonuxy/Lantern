(() => {
  // Read rendered geometry only. All controls are sent separately as browser inputs.
  const rect = el => {
    if(!el)return null;
    const r=el.getBoundingClientRect();
    return r.width && r.height ? [r.x+r.width/2,r.y+r.height/2] : null;
  };
  const head=document.querySelector('.snake.head,.snake-head,#head,[data-head],.head,.snake');
  const start=[...document.querySelectorAll('button')].find(el=>/^(start|play|start game|play again|restart)$/i.test(el.textContent.trim())&&!el.disabled);
  const score=document.querySelector('#score,[data-score],.score');
  const canvas=document.querySelector('canvas');
  let pixels=null;
  if(canvas&&!head){
    const sample=document.createElement('canvas');
    sample.width=sample.height=64;
    const ctx=sample.getContext('2d');
    ctx.drawImage(canvas,0,0,64,64);
    pixels=Array.from(new Uint32Array(ctx.getImageData(0,0,64,64).data.buffer));
  }
  return {head:rect(head),start:rect(start),length:document.querySelectorAll('.snake').length,
    score:Number(score?.textContent.match(/\d+/)?.[0]??-1),food:rect(document.querySelector('.apple,.food,#food')),pixels};
})()
