(() => {
  const elements = document.querySelectorAll('button,a,input,select,textarea,summary,[role="button"],[tabindex],canvas');
  const controls = [];
  for (const el of elements) {
    const r=el.getBoundingClientRect();
    if (!r.width || !r.height || r.right<=0 || r.bottom<=0 || r.left>=innerWidth || r.top>=innerHeight) continue;
    const x=Math.round((Math.max(0,r.left)+Math.min(innerWidth,r.right))/2);
    const y=Math.round((Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2);
    controls.push([el.tagName,x,y,(el.getAttribute('aria-label')||el.placeholder||el.innerText||el.id||'').slice(0,55),
      el.disabled?'disabled':'',el===document.activeElement?'focused':''].join(' ').trim());
    if (controls.length>=20) break;
  }
  return 'Controls X Y:\n'+controls.join('\n')+'\nText: '+(document.body?.innerText||'').slice(0,680)+
    '\nScroll Y: '+scrollY+'; horizontal overflow: '+(document.documentElement.scrollWidth>innerWidth);
})()