// Original vector artwork. A deterministic frame renderer shared by Remotion and the offline preview.
const C={navy:'#142D4E',blue:'#3266A8',teal:'#159A9C',paper:'#F1F5F9',white:'#FFFFFF',ink:'#1C3653',muted:'#58718B',line:'#D4E0EB',red:'#D65D55',amber:'#B97C26'};
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const clamp=x=>Math.max(0,Math.min(1,x));
const ease=x=>1-Math.pow(1-clamp(x),3);
const rect=(x,y,w,h,fill=C.white,stroke='none',r=16)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const txt=(x,y,s,size=24,color=C.ink,weight=500,anchor='start')=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(s)}</text>`;
const lines=(x,y,arr,size=24,color=C.ink,weight=500,anchor='start',leading=1.24)=>arr.map((s,i)=>txt(x,y+i*size*leading,s,size,color,weight,anchor)).join('');
const circle=(x,y,r,fill,stroke='none',sw=1)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const path=(d,stroke=C.blue,width=3,fill='none')=>`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const iconPaths={
 doc:'M16 7h22l10 10v40H16z M38 7v12h10 M23 29h18 M23 37h18 M23 45h11',
 cart:'M7 12h8l7 29h27l8-21H18 M27 52h.1 M46 52h.1',
 people:'M24 27a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M8 53v-5c0-10 6-15 16-15s16 5 16 15v5 M45 14a8 8 0 0 1 0 16 M44 37c8 0 13 6 13 15',
 chart:'M10 9v44h46 M20 43V30 M31 43V23 M42 43V15 M53 43V7',
 shield:'M32 6 53 15v16c0 12-10 21-21 28C21 52 11 43 11 31V15z M22 32l7 7 14-15',
 lock:'M18 28v-8a14 14 0 0 1 28 0v8 M14 28h36v28H14z M32 39v7',
 check:'M12 33l13 13 28-29',
 risk:'M32 7 58 55H6z M32 23v15 M32 46h.1',
 box:'M8 17 32 6l24 11v30L32 58 8 47z M8 17l24 12 24-12 M32 29v29 M20 12l24 12',
 money:'M7 15h50v34H7z M32 22a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M13 22h4 M47 42h4',
 chat:'M8 10h48v34H27L14 55V44H8z M18 22h28 M18 31h20',
 eye:'M5 32s10-19 27-19 27 19 27 19-10 19-27 19S5 32 5 32z M32 23a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
 search:'M27 9a18 18 0 1 0 0 36 18 18 0 0 0 0-36 M40 41l16 16',
 settings:'M10 15h44 M10 32h44 M10 49h44 M21 9v12 M44 26v12 M27 43v12',
 refresh:'M52 26A21 21 0 0 0 14 16L8 23 M8 12v11h12 M12 38a21 21 0 0 0 38 10l6-7 M56 52V41H44',
 computer:'M7 10h50v34H7z M32 44v10 M20 54h24 M17 22h30 M17 31h19',
 building:'M8 55h48 M13 55V20l19-12 19 12v35 M25 55V43h14v12 M22 25h4 M38 25h4 M22 34h4 M38 34h4',
 link:'M26 40l-6 6a10 10 0 0 1-14-14l13-13a10 10 0 0 1 14 0 M38 24l6-6a10 10 0 0 1 14 14L45 45a10 10 0 0 1-14 0 M23 41l18-18',
 cross:'M15 15l34 34 M49 15 15 49'
};
const icon=(name,x,y,size=64,color=C.blue)=>`<g transform="translate(${x},${y}) scale(${size/64})">${path(iconPaths[name]||iconPaths.doc,color,3.5)}</g>`;
const iconBadge=(name,x,y,r=34,color=C.blue,bg='#E7EFF9')=>circle(x,y,r,bg)+icon(name,x-r*.60,y-r*.60,r*1.2,color);
const arrow=(x1,y1,x2,y2,color=C.line)=>{const a=Math.atan2(y2-y1,x2-x1),l=10;return path(`M${x1} ${y1} L${x2} ${y2} M${x2-l*Math.cos(a-.55)} ${y2-l*Math.sin(a-.55)} L${x2} ${y2} ${x2-l*Math.cos(a+.55)} ${y2-l*Math.sin(a+.55)}`,color,3);};
const card=(x,y,w,h,active=false)=>rect(x+2,y+5,w,h,'#DCE6F0','none',18)+rect(x,y,w,h,C.white,active?C.teal:C.line,18);
const fade=(markup,frame,delay=0)=>{const p=ease((frame-delay)/19);return `<g opacity="${p}" transform="translate(0 ${12*(1-p)})">${markup}</g>`;};
function chip(x,y,w,s,active=false){return rect(x,y,w,34,active?'#DBF3F1':'#E7EFF9','none',17)+txt(x+w/2,y+23,s,16,active?'#147C7D':C.blue,650,'middle');}
function centerCard(x,y,w,h,name,title,sub,active=false){return card(x,y,w,h,active)+iconBadge(name,x+w/2,y+65,33,active?C.teal:C.blue,active?'#DBF3F1':'#E7EFF9')+txt(x+w/2,y+125,title,23,C.navy,700,'middle')+(sub?lines(x+w/2,y+151,Array.isArray(sub)?sub:[sub],16,C.muted,500,'middle'): '');}
function wrap(s,max=75){let out=[],line='';for(const w of s.split(/\s+/)){if(line && line.length+w.length+1>max){out.push(line);line=w;}else line+=(line?' ':'')+w;}if(line)out.push(line);return out;}
function visuals(i,b,f){let o='';
 if(i===0){
  o+=fade(rect(52,156,500,377,C.navy,'none',24)+txt(86,208,'INTERNAL FINANCIAL CONTROLS',17,'#9EC9DF',700)+txt(84,297,'IFC',112,C.white,750)+lines(88,359,['Accurate. Authorized.','Reliable.'],33,C.white,650)+path('M87 439h172','#4CC5C4',5)+txt(88,478,'A practical introduction',19,'#C6DBEA',500),f);
  const cards=[['cart','Purchases'],['people','Payroll'],['money','Revenue'],['chart','Reporting']];
  cards.forEach(([ic,t],j)=>{const x=594+(j%2)*315,y=156+Math.floor(j/2)*195;o+=fade(centerCard(x,y,286,174,ic,t,'',b>=1),f,j*5);});
 }else if(i===1){
  o+=fade(rect(52,154,330,379,C.navy,'none',22)+icon('shield',144,195,145,'#7DDBD7')+lines(217,386,['Policies, procedures','and checks'],27,C.white,700,'middle')+txt(217,472,'Reasonable assurance',18,'#A9CFDE',500,'middle'),f);
  [['lock','Protect assets'],['risk','Prevent and detect fraud'],['doc','Accurate accounting'],['chart','Reliable reporting']].forEach(([ic,t],j)=>{let x=407+(j%2)*413,y=154+Math.floor(j/2)*139;o+=fade(card(x,y,391,121,b>=1)+iconBadge(ic,x+53,y+61,30)+txt(x+96,y+68,t,22,C.navy,650),f,j*5);});
  o+=fade(rect(407,440,804,93,'#E5EFF8','none',17)+icon('building',431,457,53)+txt(503,478,'Indian statutory context',18,C.blue,650)+txt(503,506,'Companies Act, 2013',24,C.navy,700),f,18);
 }else if(i===2){
  const a=[['cart','Purchase order'],['box','Goods received'],['doc','Supplier invoice']];a.forEach(([ic,t],j)=>{let x=52+j*244;o+=fade(centerCard(x,169,224,188,ic,t,'',b>=1),f,j*6);if(j<2)o+=arrow(x+225,263,x+242,263);});
  o+=arrow(765,263,799,263,C.teal)+fade(rect(808,169,403,188,C.navy,'none',20)+iconBadge('check',862,263,32,C.teal,'#DBF3F1')+txt(913,247,'Verify & approve',28,C.white,700)+txt(913,279,'Authorized payment',19,'#B4DDE1',500),f,18);
  const wrong=b===2; o+=fade(rect(52,384,1159,145,wrong?'#FDECE9':'#E7EFF9','none',20)+iconBadge(wrong?'cross':'shield',105,456,33,wrong?C.red:C.teal,wrong?'#F9D4CE':'#D8F1F0')+txt(156,439,wrong?'Duplicate invoice blocked':'Business process + internal controls',27,wrong?C.red:C.navy,700)+txt(156,480,wrong?'Prevent incorrect, duplicate or unauthorized payments.':'Purchase the goods. Verify the documents. Approve the payment.',21,C.muted,500),f,24);
 }else if(i===3){
  const a=[['building','Control environment','Ethics and accountability'],['risk','Risk assessment','Identify potential risks'],['settings','Control activities','Approvals and checks'],['chat','Information & communication','Relevant information'],['eye','Monitoring','Review ongoing effectiveness']];
  a.forEach(([ic,t,s],j)=>{const y=150+j*77,active=b===j+1||b===6;o+=fade(card(52,y,1159,66,active)+rect(52,y,7,66,active?C.teal:'#B9CBDB','none',3)+icon(ic,78,y+13,40,active?C.teal:C.blue)+txt(140,y+29,t,23,C.navy,700)+txt(140,y+51,s,16,C.muted,500)+txt(1170,y+42,`0${j+1}`,20,active?C.teal:C.muted,650,'end'),f,j*4);});
 }else if(i===4){
  const a=[['building','Understand','Business processes'],['risk','Identify','Financial risks'],['link','Map','Relevant controls'],['doc','Document','Risk & Control Matrix']];
  a.forEach(([ic,t,s],j)=>{let x=52+j*296;o+=fade(centerCard(x,156,271,184,ic,t,s,b>=j),f,j*6);if(j<3)o+=arrow(x+272,245,x+294,245);});
  o+=fade(rect(52,363,1159,170,C.white,C.line,18)+txt(77,393,'EXAMPLE  /  RISK AND CONTROL MATRIX',16,C.blue,700)+rect(76,411,1112,33,C.navy,'none',6)+txt(95,433,'PROCESS',15,C.white,700)+txt(380,433,'RISK',15,C.white,700)+txt(743,433,'CONTROL',15,C.white,700)+txt(95,477,'Procurement',21,C.navy,600)+txt(380,477,'Duplicate payment',21,C.navy,600)+txt(743,477,'Invoice verification and approval',20,C.navy,600)+path('M352 412v78 M715 412v78',C.line,1)+txt(77,513,'Include relevant financial information systems and IT controls.',16,C.muted,500),f,22);
 }else if(i===5){
  const design=b<=3,operating=b>=4;
  o+=fade(card(52,153,565,380,design)+iconBadge('settings',111,214,34,design?C.teal:C.blue)+txt(166,204,'01  /  DESIGN',17,C.blue,700)+txt(166,235,'Is the control suitable?',27,C.navy,700)+path('M78 262h513',C.line,1)+txt(82,303,'Walkthrough',23,C.navy,700)+lines(82,338,['Follow a transaction from start to finish.','Confirm that the control is implemented.'],20,C.muted,500)+iconBadge('doc',115,439,29)+arrow(152,439,220,439,C.blue)+iconBadge('search',258,439,29)+arrow(295,439,363,439,C.blue)+iconBadge('check',402,439,29,C.teal,'#DBF3F1')+chip(82,485,208,'Design & implementation',design),f);
  o+=fade(card(642,153,569,380,operating)+iconBadge('search',701,214,34,operating?C.teal:C.blue)+txt(756,204,'02  /  OPERATING',17,C.blue,700)+txt(756,235,'Does it work in practice?',27,C.navy,700)+path('M668 262h517',C.line,1)+txt(672,303,'Test evidence',23,C.navy,700)+lines(672,338,['Review selected transactions, observe','activities and repeat procedures if needed.'],20,C.muted,500)+iconBadge('doc',706,439,29)+iconBadge('eye',789,439,29)+iconBadge('refresh',872,439,29)+iconBadge('check',955,439,29,C.teal,'#DBF3F1')+chip(672,485,214,'Operating effectiveness',operating),f,10);
 }else if(i===6){
  const a=[['risk','Identify','Control deficiency',C.red],['search','Evaluate','Severity and impact',C.amber],['settings','Remediate','Correct the weakness',C.blue],['refresh','Retest','Verify improvement',C.teal]];
  a.forEach(([ic,t,s,col],j)=>{let x=52+j*296;o+=fade(card(x,175,271,230,b===j)+iconBadge(ic,x+135,248,40,col,j===0?'#FDECE9':'#E7EFF9')+txt(x+135,320,t,27,C.navy,700,'middle')+txt(x+135,354,s,18,C.muted,500,'middle')+chip(x+71,369,128,b===j?'Current step':`Step ${j+1}`,b===j),f,j*7);if(j<3)o+=arrow(x+271,286,x+294,286,col);});
  o+=fade(rect(52,434,1159,98,C.navy,'none',18)+txt(80,475,'The objective is to strengthen controls, not simply record exceptions.',24,C.white,650)+txt(80,505,'Management owns the corrective action. Retesting verifies the result.',18,'#BAD4E6',500),f,25);
 }else if(i===7){
  o+=fade(card(52,154,565,269,b===0)+iconBadge('people',110,216,34,C.blue)+txt(165,210,'MANAGEMENT',17,C.blue,700)+txt(165,241,'Owns the controls',28,C.navy,700)+path('M78 269h513',C.line,1)+lines(82,309,['Establish and implement controls.','Maintain and monitor effectiveness.','Correct identified weaknesses.'],22,C.muted,500,'start',1.55),f);
  o+=fade(card(642,154,569,269,b===1)+iconBadge('search',700,216,34,C.teal,'#DBF3F1')+txt(755,210,'STATUTORY AUDITOR',17,C.teal,700)+txt(755,241,'Independently evaluates',28,C.navy,700)+path('M668 269h517',C.line,1)+lines(672,309,['Test relevant financial reporting controls.','Obtain sufficient evidence.','Express an opinion, where required.'],21,C.muted,500,'start',1.6),f,8);
  o+=fade(rect(52,445,1159,88,C.navy,'none',18)+icon('shield',77,463,53,'#7DDBD7')+txt(151,482,'Reasonable assurance',27,C.white,700)+txt(151,510,'Not an absolute guarantee against errors or fraud.',19,'#BAD4E6',500),f,20);
 }else{
  o+=fade(rect(52,153,1159,380,C.navy,'none',25)+icon('shield',563,178,135,'#79D7D4')+txt(632,353,'Effective controls build confidence.',37,C.white,700,'middle')+txt(632,391,'Better governance. More reliable financial reporting.',23,'#C5DEEB',500,'middle'),f);
  ['Accountability','Reliability','Confidence'].forEach((t,j)=>{o+=fade(rect(190+j*299,432,285,63,'#264665','none',13)+icon('check',207+j*299,448,30,'#7DDBD7')+txt(248+j*299,472,t,23,C.white,650),f,12+j*7);});
 }
 return o;
}
export function renderSvg({scenes,timeline,frame,subtitles=true}){
 const F=Math.max(0,Math.min(timeline.durationInFrames-1,Math.floor(frame)));let i=timeline.scenes.findIndex(s=>F>=s.startFrame&&F<s.startFrame+s.durationInFrames);if(i<0)i=8;
 const s=timeline.scenes[i],local=F-s.startFrame;const c=s.cues.find(x=>local>=x.startFrame&&local<x.endFrame);const past=[...s.cues].reverse().find(x=>local>=x.startFrame);const b=(c||past||s.cues[0]).beat;const sc=scenes[i];const p=F/(timeline.durationInFrames-1);const cap=c&&subtitles?wrap(c.text,78):[];
 const head=txt(52,40,'IFC  /  '+sc.eyebrow.toUpperCase(),17,C.blue,750)+txt(52,108,sc.title,42,C.navy,750)+txt(1211,42,`${String(i+1).padStart(2,'0')} / 09`,18,C.muted,650,'end')+path('M52 129h1159',C.line,1);
 const foot=rect(0,565,1280,155,C.navy,'none',0)+rect(52,580,1176,5,'#385570','none',3)+rect(52,580,1176*p,5,C.teal,'none',3)+(cap.length?lines(640,621-(cap.length-1)*9,cap,24,C.white,500,'middle',1.24):'')+txt(52,700,'INTERNAL FINANCIAL CONTROLS',12,'#AFC7D9',650)+txt(1228,700,'Based on ICAI Guidance Note  •  2015',12,'#AFC7D9',500,'end');
 const opacity=Math.min(1,(local+1)/9,(s.durationInFrames-local)/9);
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="100%" height="100%" font-family="Inter, Segoe UI, Arial, sans-serif" style="display:block;background:${C.paper}"><rect width="1280" height="720" fill="${C.paper}"/><g opacity="${opacity}">${head}${visuals(i,b,local)}</g>${foot}</svg>`;
}
