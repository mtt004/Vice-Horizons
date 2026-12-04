// V24: independent terminal passengers; no dependency on player clearance or luggage.
const nav24=__NAV__;
nav24.entry1.splice(1,2,[.5,.12,71],[1.5,.12,69.25],[1.5,.12,67]);
let crowd24={arrivals:0,checkedIn:0,security:0,passport:0,gateArrivals:0,replans:0,blocked:0};
let queue24={check0:[],check1:[],security0:[],security1:[],passport0:[],passport1:[]};
const roleHeight24={holiday:1.70,business:1.82,pilot:1.84,crew:1.70,security:1.83,handler:1.77,cleaner:1.66,engineer:1.80};
function point24(p){return p.slice()}
function path24(e,name,reverse=false){let a=nav24[name];if(!a)return false;e.route=(reverse?a.slice().reverse():a).map(point24);e.target=0;e.stalled=0;return true}
function distance24(a,b){return Math.hypot(a[0]-b[0],a[2]-b[2])}
function makePerson24(role,p,extra){let n=people9.length;return {id:'NPC24_'+n,role,p:point24(p),h:roleHeight24[role]||1.75,speed:.94+(n%7)*.075,heading:Math.PI,phase:n*.71,moving:false,wait:0,stalled:0,route:[],target:0,hasBag:false,...extra}}
function initCrowd24(){people9=[];for(let k in queue24)queue24[k]=[];crowd24={arrivals:0,checkedIn:0,security:0,passport:0,gateArrivals:0,replans:0,blocked:0};
 // Seed arrivals and an already-populated airside area. All initial positions checked against geometry.
 for(let i=0;i<12;i++){let side=i%2,route=nav24['entry'+side],offset=(i>>1)*1.35,p=[(side?1:-1)*.6,.12,91+offset];let e=makePerson24(i%3===0?'business':'holiday',p,{kind:'traveller',side,gate:[0,1,2,3,4,2][i%6],state:'arriving',wait:(i>>1)*1.25,hasBag:i%3!==1,task:'Arriving at terminal'});path24(e,'entry'+side);e.target=1;people9.push(e);crowd24.arrivals++}
 for(let i=0;i<6;i++){let side=i%2,p=[side?5:-5,.12,51+(i>>1)*1.4];let e=makePerson24(i%2?'business':'holiday',p,{kind:'traveller',side,gate:[2,1,0,3,4,2][i],state:'checkQueue',hasBag:i%2===0,task:'Queueing for check-in'});people9.push(e);queue24['check'+side].push(e.id)}
 // Travellers already waiting airside, including four shops and five gate areas.
 for(let i=0;i<5;i++){let side=i<2?0:1,p=nav24['gate'+side+'_'+i+'_4'].at(-1);people9.push(makePerson24(i%2?'business':'holiday',p,{kind:'waiting',gate:i,state:'gateWait',wait:18+i*5,task:'Waiting at A'+(i+1),hasBag:false,heading:Math.PI/2}))}
 for(let i=0;i<4;i++){let p=nav24['shop'+i][0],e=makePerson24(i%2?'business':'holiday',p,{kind:'shopper',shop:i,state:'shoppingIn',task:'Visiting terminal shop',hasBag:false});path24(e,'shop'+i);people9.push(e)}
 for(let i=0;i<10;i++){let roles=['cleaner','crew','cleaner','pilot','security','security','crew','crew','crew','crew'];let e=makePerson24(roles[i],nav24['staff'+i][0],{kind:'staff',staff:i,state:'patrol',task:['Terminal cleaning','Crew report','Terminal cleaning','Pilot report','Passenger assistance','Passenger assistance','Café service','Restaurant service','Retail service','Newsagent service'][i],wait:i*.35,reverse:false});path24(e,'staff'+i);if(i>=6){e.p[0]+=2;e.route=e.route.map(p=>[p[0]+2,p[1],p[2]])}people9.push(e)}
 for(let i=0;i<4;i++){let p=[[43,.12,-90],[-42,.12,-90],[600,.12,-210],[-610,.12,-210]][i];let e=makePerson24(i<2?'handler':'engineer',p,{kind:'ramp',state:'patrol',task:'Equipment inspection',wait:i*.5,reverse:false});e.route=[p,[p[0]+(i%2?3:-3),.12,p[2]+2]];people9.push(e)}
 if(window.airport)window.airport.crowd24=crowdSnapshot24;
}
function crowdSnapshot24(){let byState={};for(let e of people9)byState[e.state]=(byState[e.state]||0)+1;return {population:people9.length,counts:{...crowd24},states:byState,queues:Object.fromEntries(Object.entries(queue24).map(([k,v])=>[k,v.length])),people:people9.map(e=>({id:e.id,role:e.role,state:e.state,p:e.p.slice(),task:e.task,gate:e.gate===undefined?null:'A'+(e.gate+1),hasBag:e.hasBag,moving:e.moving}))}}
function join24(e,key,state){if(!queue24[key].includes(e.id))queue24[key].push(e.id);e.state=state;e.wait=0;e.route=[];e.target=0}
function leaveQueue24(e,key){let q=queue24[key],i=q.indexOf(e.id);if(i>=0)q.splice(i,1)}
function slot24(path,index){let d=index*1.15,p=path.at(-1).slice();for(let i=path.length-2;i>=0;i--){let q=path[i],l=distance24(p,q);if(d<=l)return [p[0]+(q[0]-p[0])*d/(l||1),p[1],p[2]+(q[2]-p[2])*d/(l||1)];d-=l;p=q.slice()}return p}
function routeToSlot24(e,path,index){let dest=slot24(path,index);if(distance24(e.p,dest)<.23)return true;if(distance24(e.p,dest)<2.2)return movePerson24(e,dest);
 // Walk along the existing polyline rather than cutting through desks or partitions.
 let best=0,dist=Infinity;for(let i=0;i<path.length;i++){let d=distance24(e.p,path[i]);if(d<dist){dist=d;best=i}}let end=0;dist=Infinity;for(let i=0;i<path.length;i++){let d=distance24(dest,path[i]);if(d<dist){dist=d;end=i}}let pts=[];if(best<end)pts=path.slice(best+1,end+1);else if(best>end)pts=path.slice(end,best).reverse();pts=pts.filter(p=>distance24(p,dest)>.24);pts.push(dest);if(pts.length>1&&distance24(pts[pts.length-2],dest)>distance24(e.p,dest)+2)pts=[dest];let goal=pts[0];return movePerson24(e,goal,.1);
}
let crowdStep24=.1;
function movePerson24(e,target,h=crowdStep24){let dx=target[0]-e.p[0],dz=target[2]-e.p[2],d=Math.hypot(dx,dz);if(d<.10){e.moving=false;return true}let speed=Math.min(e.speed,d/h),desired=Math.atan2(dx,dz),turn=Math.atan2(Math.sin(desired-e.heading),Math.cos(desired-e.heading));e.heading+=clamp(turn,-h*4.7,h*4.7);
 let ex=feet(),best=null;for(let delta of [0,.48,-.48,.94,-.94,1.57,-1.57]){let a=desired+delta,sx=Math.sin(a)*speed*h,sz=Math.cos(a)*speed*h,nx=e.p[0]+sx,nz=e.p[2]+sz;if(mode==='walk'&&Math.abs(ex[1]-e.p[1])<1.5&&Math.hypot(nx-ex[0],nz-ex[2])<.59)continue;if(people9.some(q=>q!==e&&Math.abs(q.p[1]-e.p[1])<1.5&&Math.hypot(q.p[0]-nx,q.p[2]-nz)<.44&&Math.hypot(q.p[0]-nx,q.p[2]-nz)<distance24(q.p,e.p)-.001))continue;let r=horizontal(e.p[0],e.p[2],e.p[1],sx,sz,.24,1.65,.28,true,true);if(distance24(e.p,[r[0],r[1],r[2]])<.015)continue;let score=Math.hypot(target[0]-r[0],target[2]-r[2]);if(!best||score<best.score)best={r,score};if(delta===0)break}
 if(!best){e.moving=false;e.stalled+=h;crowd24.blocked++;return false}let r=best.r,dist=distance24(e.p,[r[0],r[1],r[2]]);e.p=[r[0],floorHeight(r[0],r[2],r[1],.28),r[2]];e.phase+=dist*6.5;e.moving=dist>.005;e.stalled=0;return distance24(e.p,target)<.10;
}
function follow24(e){while(e.target<e.route.length&&distance24(e.p,e.route[e.target])<.26)e.target++;if(e.target>=e.route.length){e.moving=false;return true}movePerson24(e,e.route[e.target]);return false}
function laneFor24(e,kind){return lanes14.find(q=>q.id===(kind==='security'?(e.side?'security3':'security1'):(e.side?'passport5':'passport3')))}
function laneFlow24(e,kind){let q=laneFor24(e,kind);if(!q)return false;let key=kind+e.side,ids=queue24[key],index=ids.indexOf(e.id);if(index<0){join24(e,key,kind+'Queue');return false}
 if(e.state===kind+'Queue'){let path=kind==='security'?nav24['queue'+e.side]:nav24['connection'+e.side],dest=slot24(path,index);if(distance24(e.p,dest)>.23){routeToSlot24(e,path,index);return false}e.moving=false;if(index===0&&q.state==='idle'&&!q.occupant){q.occupant=e.id;q.state='entering';q.timer=0;e.state=kind+'Enter';e.task='Entering '+kind+' checkpoint'}return false}
 if(q.occupant!==e.id){e.state=kind+'Queue';return false}
 if(e.state===kind+'Enter'){if(q.a>.90&&movePerson24(e,[q.x,.12,q.wall-.75])){q.state='sealing';e.state=kind+'Scan';e.wait=kind==='security'?2.4:3.0;e.moving=false}return false}
 if(e.state===kind+'Scan'){e.moving=false;if(q.a<.03){q.state='scanning';e.wait-=crowdStep24;if(e.wait<=0){q.state='verified';e.state=kind+'Exit';e.task='Cleared '+kind}}return false}
 if(e.state===kind+'Exit'){if(q.b>.9&&movePerson24(e,[q.x,.12,q.exit-.8])){q.state='exiting';q.timer=0;leaveQueue24(e,key);crowd24[kind]++;return true}return false}return false
}
function tickPerson24(e){if(e.wait>0&&!e.state.endsWith('Scan')){e.wait-=crowdStep24;e.moving=false;return}
 if(e.kind==='traveller'){
  if(e.state==='arriving'){if(distance24(e.p,nav24['entry'+e.side].at(-1))<3.5||follow24(e)){join24(e,'check'+e.side,'checkQueue');e.task='Queueing for check-in'}return}
  if(e.state==='checkQueue'){let ids=queue24['check'+e.side],i=ids.indexOf(e.id),p=nav24['check'+e.side],x=e.side?5:-5;let full=nav24['entry'+e.side].concat(nav24['check'+e.side].slice(1));let dest=slot24(full,i);if(distance24(e.p,dest)>.23){routeToSlot24(e,full,i);return;}if(i===0){e.state='checkingIn';e.wait=3.5+(Number(e.id.slice(6))%3);e.task='Receiving boarding pass'}return}
  if(e.state==='checkingIn'){leaveQueue24(e,'check'+e.side);crowd24.checkedIn++;e.hasBag=false;e.state='toSecurity';e.task='Walking to security';path24(e,'queue'+e.side);return}
  if(e.state==='toSecurity'){if(distance24(e.p,nav24['queue'+e.side].at(-1))<Math.max(.8,queue24['security'+e.side].length*1.15+.4)||follow24(e)){join24(e,'security'+e.side,'securityQueue');e.task='Waiting for security'}return}
  if(e.state.startsWith('security')){if(laneFlow24(e,'security')){e.state='toPassport';path24(e,'connection'+e.side);e.task='Walking to passport control'}return}
  if(e.state==='toPassport'){if(distance24(e.p,nav24['connection'+e.side].at(-1))<Math.max(.8,queue24['passport'+e.side].length*1.15+.4)||follow24(e)){join24(e,'passport'+e.side,'passportQueue');e.task='Waiting for passport control'}return}
  if(e.state.startsWith('passport')){if(laneFlow24(e,'passport')){e.state='toConcourse';path24(e,'post'+e.side);e.task='Walking to departure lounge'}return}
  if(e.state==='toConcourse'){if(follow24(e)){e.state='toGate';let slot=people9.filter(q=>q!==e&&q.gate===e.gate&&q.gateSlot!==undefined).length%4;e.gateSlot=slot;path24(e,'gate'+e.side+'_'+e.gate+'_'+slot);e.task='Walking to gate A'+(e.gate+1)}return}
  if(e.state==='toGate'){if(distance24(e.p,e.route.at(-1))<.48||follow24(e)){e.state='gateWait';e.kind='waiting';e.task='Waiting at gate A'+(e.gate+1);crowd24.gateArrivals++}return}
 }
 if(e.kind==='waiting'){e.moving=false;e.heading+=.025*Math.sin(simulationClock*.17+e.phase);return}
 if(e.kind==='shopper'){if(follow24(e)){if(e.state==='shoppingIn'){e.state='shoppingOut';e.wait=10+e.shop*4;path24(e,'shop'+e.shop,true);e.task='Browsing products'}else{e.state='shoppingIn';e.wait=9;path24(e,'shop'+e.shop);e.task='Returning to shop'}}return}
 if(e.kind==='staff'||e.kind==='ramp'){if(follow24(e)){e.reverse=!e.reverse;e.wait=3+(e.staff||0)%4;if(e.kind==='staff'){path24(e,'staff'+e.staff,e.reverse);if(e.staff>=6)e.route=e.route.map(p=>[p[0]+2,p[1],p[2]])}else{e.route.reverse();e.target=0}}}
}
function updateCrowd24(dt){if(!showPeople){for(let q of lanes14)if(q.occupant?.startsWith('NPC24_')){q.state='idle';q.occupant=null}return}peopleBudget+=dt;let n=Math.min(5,Math.floor((peopleBudget+1e-9)/crowdStep24));if(n===0)return;peopleBudget-=n*crowdStep24;for(let k=0;k<n;k++)for(let e of people9)tickPerson24(e)}
function crowdDoor24(o){return showPeople&&people9.some(e=>distance24(e.p,o.center)<o.autoRadius&&Math.abs(e.p[1]-o.center[1])<1.2)}
