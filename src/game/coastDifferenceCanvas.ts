import { sampleCoastDistance } from './coastDistanceGrid';
/**
 * Reference-only diagnostic. Blue pixels are missing generated land, amber
 * pixels are extra generated land, and transparent pixels agree. Generated at
 * equal coordinates for both images (not from their visual bounding boxes).
 */
export function buildCoastDifferenceCanvas(referenceMask: HTMLImageElement, resolution=512): HTMLCanvasElement {
  const source=document.createElement('canvas');source.width=resolution;source.height=resolution;
  const sctx=source.getContext('2d',{willReadFrequently:true})!;
  sctx.drawImage(referenceMask,0,0,resolution,resolution);
  const pixels=sctx.getImageData(0,0,resolution,resolution).data;
  const out=document.createElement('canvas');out.width=resolution;out.height=resolution;
  const ctx=out.getContext('2d')!;const diff=ctx.createImageData(resolution,resolution);
  for(let py=0;py<resolution;py++){
    const z=py/(resolution-1)*20000-10000;
    for(let px=0;px<resolution;px++){
      const x=px/(resolution-1)*20000-10000;
      const i=(py*resolution+px)*4;
      const ref=pixels[i]>127;
      const generated=sampleCoastDistance(x,z)>0;
      if(ref===generated)continue;
      if(ref&&!generated){diff.data[i]=36;diff.data[i+1]=154;diff.data[i+2]=255;}
      else{diff.data[i]=255;diff.data[i+1]=133;diff.data[i+2]=65;}
      diff.data[i+3]=200;
    }
  }
  ctx.putImageData(diff,0,0);
  return out;
}
