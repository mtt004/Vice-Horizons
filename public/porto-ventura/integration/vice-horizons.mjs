import {ProgressiveStreamer,presets} from '../runtime/streaming.mjs';
import {createGLBLoader} from '../runtime/webgl-loader.mjs';
import {createNavigation} from '../runtime/navigation.mjs';
// Call inside the existing Vice Horizons initialization. No new game loop, input, camera, physics or AI.
export async function createPortoVentura({manifestURL,gl,hostLoad,hostDispose,scheduleUpload,onTelemetry}={}){
 const manifestAddress=new URL(manifestURL,globalThis.document?.baseURI||globalThis.location?.href),baseURL=new URL('.',manifestAddress).href;
 const get=async f=>{let r=await fetch(new URL(f,baseURL));if(!r.ok)throw Error(`Porto Ventura ${r.status} ${f}`);return r.json()};
 const [manifest,roads,collision,interiors,minimap]=await Promise.all([get(manifestAddress.href),get('navigation/roads.json'),get('collision/buildings.json'),get('navigation/interiors.json'),get('navigation/minimap.json')]);
 const navigation=createNavigation(roads,collision,interiors);let loader=null;
 if(!hostLoad){if(!gl)throw Error('Supply a WebGL2 context or your own hostLoad and hostDispose');loader=createGLBLoader(gl,{workerURL:new URL('runtime/decoder-worker.js',baseURL).href,baseURL,startupGzip:manifest.startupGzip,schedule:scheduleUpload,onTelemetry});hostLoad=loader.load;hostDispose=loader.dispose;}
 if(typeof hostDispose!=='function')throw Error('A disposal function is required');
 let startup=[],closed=false;
 async function load(a,signal){let gs=await hostLoad(a,signal);for(const g of gs){g.assetId=a.id;g.layer=a.layer||a.role;g.parentSector=a.sector;}return gs}
 const streamer=new ProgressiveStreamer(manifest,{load,dispose:hostDispose});
 try{for(const file of manifest.overview){startup.push(...await load({file,id:file,role:'proxy'}))}startup.push(...await load({file:manifest.global,id:'global',role:'global'}));}catch(e){hostDispose(startup);loader?.close();throw e;}
 function update(view,now){if(closed)return;streamer.step(view,now)}
 // Call from existing render traversal; test host frustum and feature maxError before drawing.
 function drawList(){const list=[];for(const g of startup){let blend=g.proxy?streamer.proxyBlend(g.sector):1;if(!g.proxy||blend<1)list.push({group:g,blend,proxy:!!g.proxy})}for(const v of streamer.live.values())for(const g of v.groups){let blend=streamer.groupBlend(g.assetId);if(blend>0)list.push({group:g,blend,proxy:false})}return list;}
 function close(){if(closed)return;closed=true;streamer.close();hostDispose(startup);startup=[];loader?.close()}
 return {manifest,navigation,minimap,update,drawList,close,streamer,loader,presets,baseURL};
}
// These uniforms must be used with the exact GLSL hooks in runtime/progressive-lod.glsl.md.
export function setProgressiveUniforms(gl,uniforms,entry,focal,quality='medium'){
 gl.uniform1f(uniforms.pvMix,entry.blend);gl.uniform1f(uniforms.pvProxy,entry.proxy?1:0);gl.uniform1f(uniforms.pvFocal,focal);gl.uniform1f(uniforms.pvDetailScale,(presets[quality]||presets.medium).scale);
}
