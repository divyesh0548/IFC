// Original, deterministic 2D vector graphics. Coordinates in a 1280 × 720 canvas.
const C={bg:'#F5F7FA',navy:'#15334D',ink:'#203C53',muted:'#657B8D',teal:'#168B8B',mint:'#E2F3F0',blue:'#356B9C',pale:'#E7EEF6',line:'#D7E2E9',white:'#FFFFFF',danger:'#B34E49',rose:'#FBE9E7',amber:'#A66926',sand:'#FCF0DD'};
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const ease=x=>1-(1-clamp(x))**3;
const rect=(x,y,w,h,fill=C.white,stroke='none',r=12,sw=1)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const txt=(x,y,s,size=24,color=C.ink,weight=500,align='start')=>`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${align}">${esc(s)}</text>`;
const lines=(x,y,a,sz=24,color=C.ink,weight=500,align='start',leading=1.26)=>a.map((s,i)=>txt(x,y+i*sz*leading,s,sz,color,weight,align)).join('');
const circle=(x,y,r,fill,stroke='none',sw=1)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const path=(d,color=C.blue,sw=3,fill='none',extra='')=>`<path d="${d}" stroke="${color}" stroke-width="${sw}" fill="${fill}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const iconD={
 shield:'M32 6 53 15v16c0 12-10 21-21 28C21 52 11 43 11 31V15z M22 32l7 7 14-15',
 building:'M8 56h48 M13 56V20L32 8l19 12v36 M25 56V43h14v13 M22 25h4 M38 25h4 M22 34h4 M38 34h4',
 person:'M32 27a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M13 55v-6a19 19 0 0 1 38 0v6z',
 people:'M24 27a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M8 53v-5c0-10 6-15 16-15s16 5 16 15v5 M44 14a8 8 0 0 1 0 16 M44 37c8 0 13 6 13 15',
 tree:'M24 8h16v16H24z M32 24v12 M12 36h40 M12 36v8 M32 36v8 M52 36v8 M5 44h14v14H5z M25 44h14v14H25z M45 44h14v14H45z',
 doc:'M15 7h24l10 10v40H15z M39 7v12h10 M23 28h18 M23 36h18 M23 44h12',
 money:'M7 15h50v34H7z M32 22a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M13 22h4 M47 42h4',
 lock:'M18 28v-8a14 14 0 0 1 28 0v8 M14 28h36v28H14z M32 39v7',
 risk:'M32 7 58 55H6z M32 24v14 M32 46h.1',
 check:'M12 33l13 13 28-29',
 cross:'M16 16l32 32 M48 16 16 48',
 cart:'M7 12h8l7 29h27l8-21H18 M26 53h.1 M46 53h.1',
 box:'M8 17 32 6l24 11v30L32 58 8 47z M8 17l24 12 24-12 M32 29v29 M20 12l24 12',
 chart:'M9 9v46h47 M18 44V32 M30 44V22 M42 44V15 M54 44V7',
 link:'M25 41l-6 6a10 10 0 0 1-14-14l13-13a10 10 0 0 1 14 0 M39 23l6-6a10 10 0 0 1 14 14L46 44a10 10 0 0 1-14 0 M23 41l18-18',
 clock:'M32 6a26 26 0 1 0 0 52 26 26 0 0 0 0-52 M32 16v17l11 7',
 bell:'M14 44h36l-5-9V23a13 13 0 0 0-26 0v12z M27 52h10 M32 5v5',
 search:'M27 9a18 18 0 1 0 0 36 18 18 0 0 0 0-36 M40 41l16 16',
 eye:'M5 32s10-19 27-19 27 19 27 19-10 19-27 19S5 32 5 32z M32 23a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
 refresh:'M53 25A22 22 0 0 0 14 15L8 23 M8 12v11h12 M11 39a22 22 0 0 0 39 9l6-7 M56 52V41H44',
 upload:'M10 43v13h44V43 M32 42V7 M18 21 32 7l14 14',
 list:'M10 14h5 M23 14h32 M10 32h5 M23 32h32 M10 50h5 M23 50h32',
 settings:'M10 15h44 M10 32h44 M10 49h44 M21 9v12 M44 26v12 M27 43v12',
 report:'M12 6h40v52H12z M20 44V34 M31 44V23 M42 44V16',
 chat:'M8 10h48v34H27L14 55V44H8z M18 22h28 M18 31h20'
};
const icon=(ic,x,y,size=56,col=C.blue)=>`<g transform="translate(${x} ${y}) scale(${size/64})">${path(iconD[ic]||iconD.doc,col,3.5)}</g>`;
const badge=(ic,x,y,r=27,col=C.blue,bg=C.pale)=>circle(x,y,r,bg)+icon(ic,x-r*.65,y-r*.65,r*1.3,col);
const arr=(x1,y1,x2,y2,col=C.muted,sw=2.3)=>{let a=Math.atan2(y2-y1,x2-x1),l=9;return path(`M${x1} ${y1}L${x2} ${y2} M${x2-l*Math.cos(a-.6)} ${y2-l*Math.sin(a-.6)}L${x2} ${y2}L${x2-l*Math.cos(a+.6)} ${y2-l*Math.sin(a+.6)}`,col,sw)};
const curve=(d,col=C.muted,dashed=false)=>path(d,col,2.4,'none',`marker-end="url(#arrow)" ${dashed?'stroke-dasharray="6 6"':''}`);
const fade=(s,f,delay=0)=>{let v=ease((f-delay)/15);return `<g opacity="${v}" transform="translate(0 ${10*(1-v)})">${s}</g>`};
const panel=(x,y,w,h,active=false,fill=C.white)=>rect(x,y,w,h,fill,active?C.teal:C.line,15,active?2:1);
const pill=(x,y,w,s,active=false)=>rect(x,y,w,29,active?C.mint:C.pale,'none',14)+txt(x+w/2,y+20,s,15,active?C.teal:C.blue,650,'middle');
const type=(x,y,s)=>txt(x,y,s,14,C.muted,650);
function card(x,y,w,h,ic,title,desc,active=false,theme='blue'){
 const col=theme==='red'?C.danger:theme==='amber'?C.amber:active?C.teal:C.blue;
 const tint=theme==='red'?C.rose:theme==='amber'?C.sand:active?C.mint:C.pale;
 return panel(x,y,w,h,active)+badge(ic,x+47,y+47,28,col,tint)+txt(x+88,y+40,title,23,C.navy,700)+lines(x+88,y+66,Array.isArray(desc)?desc:[desc],16,C.muted,500);
}
function tile(x,y,w,h,ic,title,sub,active=false,col=C.blue){
 return panel(x,y,w,h,active)+badge(ic,x+w/2,y+43,28,active?C.teal:col,active?C.mint:C.pale)+txt(x+w/2,y+97,title,23,C.navy,700,'middle')+(sub?lines(x+w/2,y+121,Array.isArray(sub)?sub:[sub],16,C.muted,500,'middle',1.25):'');
}
function note(x,y,w,ic,title,body,theme='teal'){
 const col=theme==='red'?C.danger:theme==='amber'?C.amber:C.teal,bg=theme==='red'?C.rose:theme==='amber'?C.sand:C.mint;
 return rect(x,y,w,79,bg,'none',12)+badge(ic,x+41,y+39,23,col,C.white)+txt(x+77,y+32,title,20,col,700)+txt(x+77,y+57,body,17,C.ink,500);
}
const processItems=['Setup','Map risks','Assign','Evidence','Review','Remediate','Monitor','Report'];
function rail(i,F){
 let out=rect(42,510,1196,54,C.white,C.line,11);
 if(i===0||i===8){out+=txt(62,531,'IFC LIFECYCLE',12,C.muted,700);for(let j=0;j<8;j++){const x=69+j*146;out+=circle(x,547,4,j<i?C.teal:C.blue)+txt(x+11,552,processItems[j],14,C.ink,600);if(j<7)out+=arr(x+103,547,x+136,547,C.line,1.5)}}
 else{
 out+=badge('eye',68,537,16,C.teal,C.mint)+txt(95,542,'Parallel throughout the cycle',15,C.muted,650)+path('M326 523v28',C.line,1)+txt(352,542,'Progress monitoring',17,C.ink,650)+path('M542 537H782',C.teal,2,'none','stroke-dasharray="5 6"')+badge('search',808,537,16,C.blue,C.pale)+txt(833,542,'Independent audit',17,C.ink,650)+path('M1025 537H1216',C.blue,2,'none','stroke-dasharray="5 6"')+circle(542+(F%100)/100*240,537,4,C.teal)+circle(1025+(F%100)/100*191,537,4,C.blue);
 }
 return out;
}
const example=(label,body,theme='teal')=>note(42,408,1196,'doc',label,body,theme);
function renderBody(i,b,f,cueF){
 let o='';
 if(i===0){
  o+=fade(rect(42,145,470,343,C.navy,'none',19)+txt(69,180,'FINANCIAL GOVERNANCE',15,'#A9C6D7',700)+icon('shield',77,207,103,'#8BD7D0')+lines(70,359,['Internal Financial','Controls'],41,C.white,700)+txt(72,453,'Identify risks. Evaluate controls.',20,'#B8D9DD',500),f);
  [['money','Incorrect payment','Financial loss'],['lock','Unauthorized transaction','Unapproved activity'],['doc','Inaccurate records','Unreliable information']].forEach(([ic,t,s],j)=>{o+=fade(card(539,145+j*94,699,78,ic,t,s,b>=1),f,j*6)});
  o+=fade(rect(539,431,699,57,C.mint,'none',12)+txt(564,466,'How do we know these controls actually work?',23,C.teal,700),f,20);
 }else if(i===1){
  o+=fade(card(42,151,340,90,'person','Site Administrator','Registers the company',b===0),f);
  o+=arr(382,196,437,196,C.teal);
  o+=fade(card(443,151,365,90,'building','Company registration','Appoint administrator',b===0),f,6);
  o+=arr(808,196,860,196,C.teal);
  o+=fade(card(867,151,371,90,'person','Company Administrator','Defines organization',b>=1),f,12);
  o+=curve('M1052 241V267H640V286',C.teal);
  ['Units','Business processes','Coordinators','Approvers'].forEach((t,j)=>{const x=42+j*302;const ic=['building','tree','people','check'][j];o+=fade(tile(x,289,290,191,ic,t,['Defined structure','Mapped activities','Assigned roles','Review ownership'][j],b>=1),f,18+j*5);});
  o+=path('M187 281V266H1093V281 M489 266V281 M791 266V281',C.line,2);
 }else if(i===2){
  o+=fade(panel(42,146,1196,83,b===0)+badge('people',85,187,28,C.teal,C.mint)+txt(130,180,'Company Coordinator',25,C.navy,700)+txt(130,206,'Builds the Risk and Control Matrix (RACM)',19,C.muted,500)+pill(1035,174,180,'Risk → Control',true),f);
  o+=fade(panel(42,248,1196,153,b>=1)+rect(62,265,1156,32,C.navy,'none',6)+txt(81,287,'BUSINESS PROCESS',14,C.white,700)+txt(343,287,'IDENTIFIED RISK',14,C.white,700)+txt(688,287,'DEFINED CONTROL',14,C.white,700)+txt(81,334,'Procurement',22,C.navy,650)+lines(343,331,['Supplier paid twice','for the same invoice'],21,C.danger,650)+lines(688,329,['Verify invoice against purchase order','and previous payment records'],21,C.ink,650)+path('M321 298v82 M665 298v82',C.line,1),f,9);
  const labels=['Procurement','Sales','Inventory','Payroll','Financial reporting'];
  labels.forEach((t,j)=>{const x=42+j*241;o+=fade(rect(x,420,232,67,b===3?C.mint:C.pale,'none',11)+txt(x+116,460,t,18,b===3?C.teal:C.ink,650,'middle'),f,18+j*3)});
 }else if(i===3){
  o+=fade(card(42,153,373,96,'people','Coordinator','Assigns each control',b===0),f);
  o+=arr(415,200,449,200,C.teal);
  o+=fade(card(455,153,372,96,'person','Process Owner','Performs assigned control',b===0),f,5);
  o+=arr(827,200,861,200,C.teal);
  o+=fade(card(867,153,371,96,'check','Approver','Reviews submitted evidence',b===0),f,10);
  [['clock','Set deadlines'],['check','Activate control'],['bell','Notify & remind']].forEach(([ic,t],j)=>{const x=42+j*403;o+=fade(tile(x,271,390,126,ic,t,'',b>=1&&j<2||b>=2),f,14+j*5);if(j<2)o+=arr(x+390,334,x+403,334,C.line,1.7)});
  o+=fade(example('Example assignment','Invoice verification → Process Owner → Approver, with a submission deadline'),f,23);
 }else if(i===4){
  const docs=[['doc','Verified invoice'],['cart','Purchase order'],['money','Payment record'],['check','Approval document']];
  docs.forEach(([ic,t],j)=>{const x=42+j*301;o+=fade(tile(x,147,289,159,ic,t,'',b>=1),f,j*5)});
  o+=path('M186 306v18H1090v-18 M487 306v18 M788 306v18',C.line,2);
  o+=arr(640,324,640,339,C.teal);
  o+=fade(rect(42,345,1196,142,C.navy,'none',16)+badge('person',101,415,35,C.teal,C.mint)+txt(155,395,'Process Owner',25,C.white,700)+txt(155,426,'Evidence + explanation',20,'#C8DCE7',500)+arr(501,416,668,416,'#82B9C4',3)+badge('upload',713,416,32,C.teal,C.mint)+txt(767,402,'Submit for review',26,C.white,700)+txt(767,434,'Independent verification by Approver',19,'#C8DCE7',500),f,18);
 }else if(i===5){
  const a=b>=1; o+=fade(rect(460,145,360,79,C.navy,'none',12)+badge('search',503,185,25,C.teal,C.mint)+txt(542,178,'Approver review',25,C.white,700)+txt(542,204,'Assess evidence and effectiveness',16,'#C7DBE6',500),f);
  o+=path('M640 224V248H231V266 M640 248H1049V266 M640 248V266',C.line,2);
  const states=[['chat','Returned','Correction / resubmission',C.amber,C.sand,b===1],['check','Effective','Completed assessment',C.teal,C.mint,b===2],['risk','Ineffective','Deficiency management',C.danger,C.rose,b===3]];
  states.forEach(([ic,t,sub,col,bg,on],j)=>{const x=42+j*403;o+=fade(panel(x,269,390,136,on)+badge(ic,x+50,315,28,col,bg)+txt(x+92,310,t,24,col,700)+txt(x+92,337,sub,17,C.muted,600)+rect(x+18,368,354,7,on?col:C.line,'none',3),f,8+j*5)});
  o+=fade(b===1?(rect(42,416,1196,79,C.sand,'none',12)+badge('refresh',82,456,23,C.amber,C.white)+txt(118,446,'Correction loop',20,C.amber,700)+txt(118,471,'Return for clarification',16,C.ink,500)+pill(365,441,208,'Process Owner corrects')+arr(582,455,623,455,C.amber)+pill(635,441,190,'Resubmit evidence')+arr(834,455,875,455,C.amber)+pill(887,441,318,'Approver reviews again',true)):b===2?note(42,416,1196,'check','Effective control','Complete the control assessment and retain the review outcome.'):b===3?note(42,416,1196,'risk','Deficiency identified','The control did not adequately address the risk; begin deficiency management.','red'):note(42,416,1196,'eye','Review the evidence','Determine whether invoice verification actually took place.'),cueF,0);
 }else if(i===6){
  o+=fade(note(42,145,1196,'risk','Deficiency: duplicate invoice check not performed','The risk of a duplicate supplier payment remains.','red'),f);
  o+=fade(tile(42,242,300,155,'person','Process Owner','Proposes response',b===0),f,5);
  o+=arr(342,318,385,318,C.teal);
  o+=fade(panel(391,242,488,155,b>=1)+txt(414,270,'Mitigation / compensating controls',22,C.navy,700)+badge('settings',438,311,20,C.teal,C.mint)+txt(470,317,'Automated duplicate invoice check',18,C.ink,600)+badge('check',438,360,20,C.teal,C.mint)+txt(470,366,'Additional payment approval',18,C.ink,600),f,10);
  o+=arr(879,318,927,318,C.teal);
  o+=fade(tile(933,242,305,155,'search','Approver','Review proposed plan',b>=2),f,15);
  o+=fade(note(42,415,1196,'doc','Document the response','Address the identified risk and retain the reviewed mitigation plan.'),f,20);
 }else if(i===7){
  o+=fade(panel(42,145,586,342,b===0)+badge('eye',99,197,34,C.teal,C.mint)+txt(153,190,'Monitoring',29,C.navy,700)+txt(153,219,'Coordinators & Company Administrators',17,C.muted,500)+path('M67 249H603',C.line,1),f);
  const items=[['chart','Overall progress'],['clock','Pending and overdue submissions'],['risk','Identified deficiencies']];
  items.forEach(([ic,t],j)=>{o+=fade(badge(ic,93,286+j*66,21,C.teal,C.mint)+txt(128,292+j*66,t,21,C.ink,600),f,6+j*4)});
  o+=fade(panel(650,145,588,342,b===1)+badge('search',707,197,34,C.blue,C.pale)+txt(761,190,'Independent audit',29,C.navy,700)+txt(761,219,'Auditors independently examine',17,C.muted,500)+path('M675 249H1213',C.line,1),f,10);
  [['list','Control assessments'],['doc','Supporting evidence'],['check','Review outcomes']].forEach(([ic,t],j)=>{o+=fade(badge(ic,701,286+j*66,21,C.blue,C.pale)+txt(736,292+j*66,t,21,C.ink,600),f,16+j*4)});
 }else{
  if(b===3){
   o+=fade(rect(42,145,1196,342,C.navy,'none',20)+icon('shield',586,170,108,'#8BD7D0')+txt(640,334,'STRATA',63,C.white,750,'middle')+txt(640,383,'Simplifying Controls. Strengthening Governance.',31,'#D2E9EB',650,'middle')+path('M572 424h136','#8BD7D0',4),cueF);
  }else{
   o+=fade(rect(42,145,1196,75,C.navy,'none',13)+badge('report',83,182,25,C.teal,C.mint)+txt(122,179,'Consolidated IFC reporting',27,C.white,700)+txt(122,203,'Management oversight at the end of the assessment cycle',16,'#C7DBE6',500),f);
   [['check','Control effectiveness'],['risk','Identified weaknesses'],['settings','Outstanding actions']].forEach(([ic,t],j)=>{const x=42+j*403;o+=fade(tile(x,241,390,132,ic,t,'',b>=0),f,6+j*5)});
   o+=fade(rect(42,394,1196,94,C.mint,'none',13)+badge('refresh',91,441,30,C.teal,C.white)+txt(137,433,'Continuous improvement',26,C.teal,700)+txt(137,461,'Strengthen internal controls and prepare for the next assessment cycle.',20,C.ink,500)+path('M1119 445a24 24 0 1 0 18-29','#168B8B',3,'none','marker-end="url(#arrow)"'),f,20);
  }
 }
 return o;
}
function wrap(text,max=78){let a=[],line='';for(let w of text.split(/\s+/)){if(line&&line.length+w.length+1>max){a.push(line);line=w;}else line+=(line?' ':'')+w}if(line)a.push(line);return a}
export function renderSvg({scenes,timeline,frame,subtitles=true}){
 const F=clamp(Math.floor(frame),0,timeline.durationInFrames-1);
 let i=timeline.scenes.findIndex(s=>F>=s.startFrame&&F<s.startFrame+s.durationInFrames);if(i<0)i=timeline.scenes.length-1;
 const s=timeline.scenes[i],local=F-s.startFrame;
 const cue=s.cues.find(c=>local>=c.startFrame&&local<c.endFrame);
 const prev=[...s.cues].reverse().find(c=>local>=c.startFrame);
 const active=cue||prev||s.cues[0];const b=active.beat;
 const beatStart=s.cues.find(c=>c.beat===b).startFrame;
 const sc=scenes[i];
 const header=txt(42,39,'STRATA',22,C.navy,750)+rect(144,21,4,23,C.teal,'none',2)+txt(163,39,'IFC LIFECYCLE',15,C.muted,650)+txt(42,103,sc.title,39,C.navy,720)+txt(1238,39,i===0?'OVERVIEW':processItems[i-1].toUpperCase(),15,C.teal,700,'end')+path('M42 121H1238',C.line,1);
 const cap=cue&&subtitles?wrap(cue.text,78):[];
 const foot=rect(0,581,1280,139,C.navy,'none',0)+rect(42,594,1196,4,'#37536D','none',2)+rect(42,594,1196*F/Math.max(1,timeline.durationInFrames-1),4,'#62C9C4','none',2)+(cap.length?lines(640,640-(cap.length-1)*10,cap,24,C.white,500,'middle',1.22):'')+txt(42,705,'STRATA  /  INTERNAL FINANCIAL CONTROLS',12,'#9DB6C7',650)+txt(1238,705,'Lifecycle explainer',12,'#9DB6C7',500,'end');
 // Ease the motion while keeping captions and progress tied to the audio clock.
 const motionRate=0.6;
 const sceneAlpha=Math.min(1,(local+1)/10,(s.durationInFrames-local)/10);
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="100%" height="100%" style="display:block;background:${C.bg}" font-family="Inter,Segoe UI,Arial,sans-serif"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" fill="${C.teal}"/></marker></defs><rect width="1280" height="720" fill="${C.bg}"/>${header}<g opacity="${sceneAlpha}">${renderBody(i,b,local*motionRate,Math.max(0,local-beatStart)*motionRate)}</g>${rail(i,F*motionRate)}${foot}</svg>`;
}
