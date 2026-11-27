class TerrainChart {
  constructor(onSelect, options={}) {
    this.options=options;
    this.host=document.querySelector('#plot'); this.canvas=document.querySelector('#terrain');
    this.overlay=document.querySelector('#marks'); this.flat=document.querySelector('#flat');
    this.tip=document.querySelector('#tip'); this.onSelect=onSelect; this.mode=3; this.yaw=.74;
    try { this.renderer=new THREE.WebGLRenderer({canvas:this.canvas,alpha:true,antialias:true}); this.renderer.setClearColor(0,0); }
    catch { this.mode=2; }
    this.confirmedRows=INDEX_ROWS;
    this.rows=INDEX_ROWS;
    this.lastCloseDate=INDEX_ROWS.at(-1)[0];
    this.byDate=new Map(INDEX_ROWS.map((r,i)=>[r[0],i]));
    this.host.addEventListener('pointerdown',e=>{if(e.target.tagName==='BUTTON')return;this.drag={x:e.clientX,yaw:this.yaw,moved:false};});
    this.host.addEventListener('pointermove',e=>this.move(e));
    const release=()=>{this.drag=null};
    this.host.addEventListener('pointerup',release);this.host.addEventListener('pointercancel',release);
    this.host.addEventListener('pointerleave',()=>{release();this.tip.hidden=true});
    this.host.addEventListener('keydown',e=>{
      if(e.target!==this.host||!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();
      this.cursor=Math.max(this.start,Math.min(this.stop,(this.cursor??this.start)+(e.key==='ArrowLeft'?-1:1)));
      this.showTip(this.cursor,this.xy(this.rows[this.cursor][0],this.rows[this.cursor][1]));
    });
    new ResizeObserver(()=>{if(this.host.clientWidth&&this.event!==undefined)this.draw()}).observe(this.host);
  }
  set(event,range,mode) {this.event=event;this.focus=range==='focus';this.recent=range==='recent';this.mode=this.renderer?mode:2;this.cursor=null;this.draw();}
  xy(date,val,z=0){return [this.xpos(Date.parse(date))+z*this.shear,this.toY(val)-z*this.rise];}
  draw() {
    const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h)return;
    this.tip.hidden=true;this.overlay.replaceChildren();
    const evt=WINDOWS[this.event], index=this.byDate;
    this.start=this.focus?Math.max(0,index.get(evt[2])-Math.max(12,Math.round((index.get(evt[3])-index.get(evt[2]))*.15))):0;
    this.stop=this.focus?Math.min(INDEX_ROWS.length-1,index.get(evt[3])+Math.max(22,Math.round((index.get(evt[3])-index.get(evt[2]))*.25))):this.rows.length-1;
    if(this.recent)this.start=Math.max(0,this.stop-59);
    const rows=this.rows.slice(this.start,this.stop+1), three=this.mode===3;
    this.base=h-34;this.depth=three?Math.min(58,w*.078):0;this.shear=this.yaw;this.rise=.46;
    const left=42+Math.max(0,-this.shear*this.depth),right=w-16-Math.max(0,this.shear*this.depth);
    this.t0=Date.parse(rows[0][0]);this.t1=Date.parse(rows.at(-1)[0]);this.xpos=t=>left+(t-this.t0)/(this.t1-this.t0)*(right-left);
    const top=Math.max(...rows.map(r=>r[2]??r[1])),plotHeight=this.base-30-this.depth*this.rise;
    let toY,levels=[];
    if(this.options.longHistory&&!this.focus&&!this.recent){
      const floor=2,ceiling=top*1.06;
      toY=v=>this.base-Math.log(v/floor)/Math.log(ceiling/floor)*plotHeight;
      levels=[5,20,100,500,2000,6000].filter(v=>v<=ceiling);
    }else{
      const min=(this.options.longHistory||this.recent)?Math.min(...rows.map(r=>r[1])):0;
      const floor=Math.max(0,min-(top-min)*.1), span=top-floor;
      const raw=span/4, magnitude=10**Math.floor(Math.log10(raw)),step=([1,2,2.5,5,10].find(s=>s*magnitude>=raw)||10)*magnitude;
      toY=v=>this.base-(v-floor)/span*plotHeight;
      for(let v=Math.ceil(floor/step)*step;v<=top;v+=step)levels.push(Number(v.toPrecision(8)));
    }
    this.toY=toY;
    const meshLines=[], grid=[], slices=[], braces=[], ridge=[], frontFace=[], topFace=[];
    const pos=(x,y,z)=>[x,h-y,z];
    const seg=(arr,a,b)=>arr.push(...a,...b);
    const front=(x,y)=>pos(x,y,0),back=(x,y,d=this.depth)=>pos(x+d*this.shear,y-d*this.rise,-d);
    const label=(cls,s,x,y)=>{const el=document.createElement('span');el.className=cls;el.textContent=s;el.style.left=x+'px';el.style.top=y+'px';this.overlay.append(el);return el};
    for(const v of levels){
      let y=toY(v);if(y<12)break;
      seg(grid,back(left,y),back(right,y));seg(grid,front(left,y),back(left,y));label('axis yaxis',String(v),left-6,y);
    }
    const year0=Number(rows[0][0].slice(0,4)),year1=Number(rows.at(-1)[0].slice(0,4)),tics=[];
    if(!this.focus&&!this.recent){
      const interval=this.options.longHistory?(w<550?25:15):(w<550?10:5);
      tics.push([this.t0,String(year0)]);
      for(let y=Math.ceil((year0+interval*.55)/interval)*interval;y<=year1-interval*.55;y+=interval)tics.push([Date.UTC(y,0,1),String(y)]);
      tics.push([this.t1,String(year1)]);
    }
    else {let n=w<500?3:5;for(let i=0;i<=n;i++){let t=this.t0+(this.t1-this.t0)*i/n;const date=new Date(t).toISOString();tics.push([t,this.recent?date.slice(5,10):date.slice(0,year1-year0>4?4:7)]);}}
    for(const [t,s] of tics){let x=this.xpos(t);seg(grid,front(x,this.base+3),back(x,this.base));label('axis',s,x,this.base+9);}
    if(three){for(let k=0;k<=24;k++){let x=left+(right-left)*k/24;seg(grid,front(x,this.base),back(x,this.base));}
      for(let d=0;d<=this.depth+.1;d+=this.depth/6)seg(grid,back(left,this.base,d),back(right,this.base,d));}
    // Keep both price extremes in each screen column when compressing the daily series.
    const points=[];let bucket=null;
    const flush=()=>{if(!bucket)return;for(const r of [...new Set([bucket.first,bucket.min,bucket.max,bucket.last])].sort((a,b)=>a[0].localeCompare(b[0])))points.push([this.xpos(Date.parse(r[0])),toY(r[1])]);};
    for(const r of rows){if(r[0]===this.quoteDate)continue;const bin=Math.floor(this.xpos(Date.parse(r[0]))/1.6);if(!bucket||bucket.bin!==bin){flush();bucket={bin,first:r,min:r,max:r,last:r};}else{if(r[1]<bucket.min[1])bucket.min=r;if(r[1]>bucket.max[1])bucket.max=r;bucket.last=r;}}flush();
    let lastBrace=-Infinity;const base=this.base;
    for(let i=0;i<points.length;i++){
      const [x,y]=points[i],a=front(x,y),b=back(x,y);
      if(x-lastBrace>4){seg(braces,front(x,base),a);if(three)seg(slices,a,b);lastBrace=x;}
      if(!i)continue;const [px,py]=points[i-1],p=front(px,py),q=back(px,py);
      seg(ridge,p,a);frontFace.push(...p,...front(px,base),...a,...a,...front(px,base),...front(x,base));
      if(three){topFace.push(...p,...a,...q,...a,...b,...q);for(let k=1;k<=6;k++)seg(meshLines,back(px,py,this.depth*k/6),back(x,y,this.depth*k/6));}
    }
    this.canvas.hidden=!this.renderer;this.flat.hidden=!!this.renderer;
    if(this.renderer){
      const rr=this.renderer;rr.setPixelRatio(Math.min(devicePixelRatio||1,2));rr.setSize(w,h,false);
      const scene=new THREE.Scene(),cam=new THREE.OrthographicCamera(0,w,h,0,.1,1500);cam.position.z=500;
      function add(arr,mat,isMesh,order){if(!arr.length){mat.dispose();return}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(arr,3));const obj=isMesh?new THREE.Mesh(g,mat):new THREE.LineSegments(g,mat);obj.renderOrder=order;scene.add(obj);}
      const line=(arr,color,opacity,order)=>add(arr,new THREE.LineBasicMaterial({color,transparent:true,opacity,depthWrite:false,depthTest:false}),false,order);
      const face=(arr,color,alpha,order)=>add(arr,new THREE.MeshBasicMaterial({color,transparent:true,opacity:alpha,side:THREE.DoubleSide,depthTest:false,depthWrite:false}),true,order);
      const palette=this.options.palette??[0x75917e,0x347342,0x426c36,0xa2d575,0x9dd87c,0xd3f5a5,0xd8ffa0];
      line(grid,palette[0],.23,0);face(frontFace,palette[1],.66,1);face(topFace,palette[2],.75,2);
      line(meshLines,palette[3],.41,3);line(braces,palette[4],.44,4);line(slices,palette[5],.43,5);line(ridge,palette[6],1,6);
      rr.render(scene,cam);for(const o of scene.children){o.geometry.dispose();o.material.dispose();}
    }else{
      const ratio=Math.min(devicePixelRatio||1,2);this.flat.width=w*ratio;this.flat.height=h*ratio;const ctx=this.flat.getContext('2d');ctx.scale(ratio,ratio);ctx.lineWidth=1;
      ctx.strokeStyle='#33463b';ctx.beginPath();for(let i=0;i<grid.length;i+=6){ctx.moveTo(grid[i],h-grid[i+1]);ctx.lineTo(grid[i+3],h-grid[i+4]);}ctx.stroke();
      ctx.beginPath();ctx.moveTo(points[0][0],base);for(const p of points)ctx.lineTo(...p);ctx.lineTo(points.at(-1)[0],base);ctx.closePath();ctx.fillStyle=this.options.flatFill??'#294c35';ctx.fill();
      ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.strokeStyle=this.options.flatLine??'#c4f79b';ctx.stroke();
    }
    const order=[...WINDOWS.keys()].filter(i=>i!==this.event).concat(this.event);
    for(const i of order){const selected=i===this.event;if(this.focus&&!selected)continue;
      for(const low of [false,true]){
        const date=WINDOWS[i][low?3:2],row=INDEX_ROWS[index.get(date)],val=row[low?3:2]??row[1],time=Date.parse(date);if(time<this.t0||time>this.t1)continue;
        const [x,y]=this.xy(date,val),p=document.createElement('button');p.className='point '+(low?'low ':'')+(selected?'selected':'');p.style.left=x+'px';p.style.top=y+'px';
        p.title=NOTES[i][0]+' · '+(low?'底部 ':'顶部 ')+fmt(val)+' · '+date;p.setAttribute('aria-label',p.title);p.onclick=()=>this.onSelect(i);this.overlay.append(p);
        if(selected){let length=low?Math.min(18,base-y-4):12;let yy=low?y+length:y-length;
          const stem=label('stem '+(low?'low':''),'',x,Math.min(y,yy));stem.style.height=Math.abs(yy-y)+'px';
          const pin=label('pin '+(low?'low':''),'',Math.max(54,Math.min(w-56,x)),yy);pin.innerHTML='<small>'+(low?'底部':'顶部')+'</small>'+fmt(val);}
      }
    }
    const end=rows.at(-1);
    if(end[0]===this.quoteDate && rows.length>1){
      const [x,y]=this.xy(end[0],end[1]), prev=rows.at(-2);
      const [px,py]=this.xy(prev[0],prev[1]);
      const line=label('quote-segment','',px,py);
      line.style.width=Math.hypot(x-px,y-py)+'px';
      line.style.transform='rotate('+Math.atan2(y-py,x-px)+'rad)';
      const dot=label('quote-point','',x,y);
      dot.title='最新报价 '+fmt(end[1]);
    }
    document.querySelector('#quote').textContent=fmt(end[1]);
    document.querySelector('#quoteDate').textContent=end[0].replaceAll('-','.');
    document.querySelector('#valueCaption').textContent=end[0]===this.quoteDate?'最新报价 · 点':
      this.focus?'图示区间期末收盘 · 点':this.rows===INDEX_ROWS?'快照期末收盘 · 点':'最新日线收盘 · 点';
  }
  move(e){if(this.drag&&this.mode===3&&e.buttons){const dx=e.clientX-this.drag.x;if(Math.abs(dx)>3||this.drag.moved){this.drag.moved=true;this.yaw=Math.max(-1.15,Math.min(1.15,this.drag.yaw+dx/120));this.draw();return;}}
    if(e.target.tagName==='BUTTON'){this.tip.hidden=true;return}
    const r=this.host.getBoundingClientRect(),x=e.clientX-r.left;let lo=this.start,hi=this.stop;
    while(lo<hi){const mid=(lo+hi)>>1;if(this.xpos(Date.parse(this.rows[mid][0]))<x)lo=mid+1;else hi=mid;}
    if(x<this.xpos(this.t0)-2||x>this.xpos(this.t1)+2){this.tip.hidden=true;return}
    if(lo>this.start&&Math.abs(this.xpos(Date.parse(this.rows[lo-1][0]))-x)<Math.abs(this.xpos(Date.parse(this.rows[lo][0]))-x))lo--;
    this.cursor=lo;this.showTip(lo,[x,e.clientY-r.top]);
  }
  showTip(i,[x,y]){const r=this.rows[i];this.tip.innerHTML=r[0]+(r[0]===this.quoteDate?'<br>最新报价 ':'<br>收盘 ')+fmt(r[1])+(r.length>3?'<br>高 '+fmt(r[2])+'　低 '+fmt(r[3]):'');this.tip.hidden=false;this.tip.style.left=Math.max(3,Math.min(this.host.clientWidth-this.tip.offsetWidth-3,x+12))+'px';this.tip.style.top=Math.max(0,Math.min(this.host.clientHeight-this.tip.offsetHeight,y-37))+'px';}
}
