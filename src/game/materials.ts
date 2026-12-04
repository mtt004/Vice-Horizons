import * as THREE from 'three';
import { createPbrSurfaceTextures } from './surfacePbr';
import { hash2D } from './geoMath';
import { PORTO_HALF, PORTO_ORIGIN, PORTO_YAW, isPortoReplacementArea, portoCoastZ, portoWaterlineZ, portoBlendWeight, worldToPorto } from './portoPlacement';
import { COAST_FIELD_SIZE } from './coastDistanceGrid';
import { getSignedIslandDistance } from './terrainBase';

export interface MaterialLibrary {
  terrain: THREE.MeshStandardMaterial;
  roadHighway: THREE.MeshStandardMaterial;
  roadArterial: THREE.MeshStandardMaterial;
  roadBridge: THREE.MeshStandardMaterial;
  roadPad: THREE.MeshStandardMaterial;
  roadStone: THREE.MeshStandardMaterial;
  roadDirt: THREE.MeshStandardMaterial;
  bridgeWall: THREE.MeshStandardMaterial;
  bridgePier: THREE.MeshStandardMaterial;
  ocean: THREE.MeshStandardMaterial;
  inlandWater: THREE.MeshStandardMaterial;
  stuccoWall: THREE.MeshStandardMaterial;
  terracottaRoof: THREE.MeshStandardMaterial;
  modernGlass: THREE.MeshStandardMaterial;
  darkTrim: THREE.MeshStandardMaterial;
  warehouseHull: THREE.MeshStandardMaterial;
  palmTrunk: THREE.MeshStandardMaterial;
  palmFrond: THREE.MeshStandardMaterial;
  rainforestTrunk: THREE.MeshStandardMaterial;
  rainforestCrown: THREE.MeshStandardMaterial;
  rock: THREE.MeshStandardMaterial;
  runway: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function createAsphaltTexture(
  isHighway: boolean,
  maxAniso: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Different aggregate tones for highways and local asphalt.
  ctx.fillStyle = isHighway ? '#2a3038' : '#353c45';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle aggregate grain
  for (let i = 0; i < 3200; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 256;
    const shade = 40 + ((i * 29) % 34);
    ctx.fillStyle = `rgb(${shade},${shade + 3},${shade + 7})`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/** Micro-roughness variation: worn aggregate stays matte between thin water films. */
function createSettsTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#6d6558';
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 12; row++) {
    const y = row * 256 / 12;
    for (let column = 0; column < 8; column++) {
      const x = column * 32 + (row % 2) * 16;
      const shade = (column * 13 + row * 17 + row * column * 7) % 25;
      ctx.fillStyle = `rgb(${148 + shade} ${139 + shade} ${125 + shade})`;
      ctx.fillRect(x, y, 30, 19.5);
      ctx.fillRect(x - 256, y, 30, 19.5);
      ctx.fillStyle = 'rgba(235,223,201,0.25)';
      ctx.fillRect(x, y, 30, 1.3);
      ctx.fillRect(x - 256, y, 30, 1.3);
    }
  }
  const stone = new THREE.CanvasTexture(canvas);
  stone.colorSpace = THREE.SRGBColorSpace;
  stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
  stone.anisotropy = maxAniso;
  return stone;
}

function createRoadRoughnessTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const grain = ((x*73+y*197+(x*y*31))%41)/255;
    const streak = Math.sin(x*0.7+y*0.13)*0.035;
    const level = Math.max(0,Math.min(255,Math.round(202+grain*255+streak*255)));
    ctx.fillStyle=`rgb(${level},${level},${level})`;
    ctx.fillRect(x,y,1,1);
  }
  const tex=new THREE.CanvasTexture(canvas);
  tex.wrapS=THREE.RepeatWrapping;
  tex.wrapT=THREE.RepeatWrapping;
  return tex;
}

function createTerrainDetailBump(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const x = Math.floor(hash2D(i, 0, 411) * 256);
    const y = Math.floor(hash2D(i, 1, 412) * 256);
    const v = Math.floor(94 + hash2D(i, 2, 413) * 70);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 3, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createFacadeWindowTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#d8dee9';
  ctx.fillRect(0, 0, 256, 256);

  const cols = 8;
  const rows = 8;
  const cw = 256 / cols;
  const ch = 256 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lit = (r * 7 + c * 13) % 5 === 0;
      ctx.fillStyle = lit ? '#7dd3fc' : '#1e3a5f';
      ctx.fillRect(c * cw + 5, r * ch + 5, cw - 10, ch - 10);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(c * cw + 6, r * ch + 6, cw - 12, 4);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createTerracottaTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#b4533c';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 16) {
    ctx.fillStyle = 'rgba(70, 24, 14, 0.28)';
    ctx.fillRect(0, y, 128, 3);
    for (let x = (y % 32 === 0 ? 0 : 8); x < 128; x += 16) {
      // Roman pan/barrel clay tiles: alternate courses carry curved edges.
      ctx.fillStyle = 'rgba(255, 190, 140, 0.18)';
      ctx.fillRect(x, y + 3, 10, 12);
      ctx.strokeStyle = 'rgba(73, 34, 25, 0.20)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x + 5, y + 5, 5, 0, Math.PI); ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = maxAniso;
  return tex;
}

function createStuccoTexture(maxAniso: number): THREE.CanvasTexture {
  // Colour stays white so deterministic per-building vertex tint is retained.
  const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;
  const ctx=canvas.getContext('2d')!;
  for(let y=0;y<128;y++)for(let x=0;x<128;x++) {
    const mix=(x*37+y*151+x*y*13)%29;
    const shade=225+mix;
    ctx.fillStyle=`rgb(${shade},${shade},${shade-3})`;
    ctx.fillRect(x,y,1,1);
  }
  // Subtle limewash ageing, with no repeating modern office-window pattern.
  for(let i=0;i<60;i++) {
    const x=(i*41+13)%128,y=(i*89+7)%128;
    ctx.fillStyle=i%3===0?'rgba(110,90,68,0.045)':'rgba(255,255,241,0.065)';
    ctx.fillRect(x,y,1+(i%4),4+(i%9));
  }
  // Faint limewash streaks, salt efflorescence and hairline plaster cracks.
  // These are tileable deterministic details; no copyrighted texture assets.
  for(let i=0;i<34;i++){
    const x=(i*79+29)%128,y=(i*43+11)%98;
    const length=12+(i*17)%33;
    const grad=ctx.createLinearGradient(x,y,x,y+length);
    grad.addColorStop(0,'rgba(88,74,61,0.00)');
    grad.addColorStop(.32,'rgba(83,75,65,0.07)');
    grad.addColorStop(1,'rgba(83,75,65,0.015)');
    ctx.fillStyle=grad;
    ctx.fillRect(x,y,1+(i%3),length);
  }
  ctx.lineWidth=.7;
  for(let i=0;i<13;i++){
    let x=(i*37+13)%128,y=(i*67+19)%128;
    ctx.strokeStyle='rgba(86,76,68,0.10)';
    ctx.beginPath();ctx.moveTo(x,y);
    for(let k=0;k<4;k++){x+=((i+k)%3-1)*1.8;y+=3+(k%2);ctx.lineTo(x,y);}
    ctx.stroke();
  }
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.wrapS=THREE.RepeatWrapping;tex.wrapT=THREE.RepeatWrapping;
  tex.anisotropy=maxAniso;return tex;
}

/** One byte per sample, with the coastline and near shelf sampled from the host terrain. */
function createCoastalDistanceTexture(): THREE.DataTexture {
  const size = COAST_FIELD_SIZE;
  const values = new Uint8Array(size * size);
  const step = 20000 / (size - 1);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = column * step - 10000, z = row * step - 10000;
      let distance = getSignedIslandDistance(x, z);
      if (isPortoReplacementArea(x, z, 160)) {
        const local = worldToPorto(x, 0, z);
        distance += (portoWaterlineZ(local.x) - portoCoastZ(local.x)) * portoBlendWeight(local.x, local.z);
      }
      values[row * size + column] = Math.round(THREE.MathUtils.clamp(160 + distance * .65, 0, 255));
    }
  }
  const texture = new THREE.DataTexture(values, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  texture.name = 'Island shoreline field';
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer): MaterialLibrary {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const hwyTex = createAsphaltTexture(true, maxAniso);
  const roadTex = createAsphaltTexture(false, maxAniso);
  const bumpTex = createTerrainDetailBump(maxAniso);
  const asphaltRoughness = createRoadRoughnessTexture();
  const settsTex = createSettsTexture(maxAniso);
  const facadeTex = createFacadeWindowTexture(maxAniso);
  const terracottaTex = createTerracottaTexture(maxAniso);
  const stuccoTex = createStuccoTexture(maxAniso);
  const stuccoSurface = createPbrSurfaceTextures('stucco', 256);
  const roofSurface = createPbrSurfaceTextures('terracotta', 256);

  const terrain = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
    bumpMap: bumpTex,
    bumpScale: 0.24,
  });
  terrain.onBeforeCompile = shader => {
    shader.uniforms.portoTerrainCut = { value: new THREE.Vector4(PORTO_ORIGIN.x, PORTO_ORIGIN.z,
      Math.cos(PORTO_YAW), Math.sin(PORTO_YAW)) };
    shader.uniforms.terrainGrain = { value: bumpTex };
    shader.vertexShader = 'varying vec2 vPortoTerrainXZ;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvPortoTerrainXZ = position.xz;');
    shader.fragmentShader = 'uniform vec4 portoTerrainCut;\nuniform sampler2D terrainGrain;\nvarying vec2 vPortoTerrainXZ;\n' +
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
          vec2 portoDelta = vPortoTerrainXZ - portoTerrainCut.xy;
          vec2 portoLocal = vec2(dot(portoDelta, vec2(portoTerrainCut.z, -portoTerrainCut.w)),
            dot(portoDelta, vec2(portoTerrainCut.w, portoTerrainCut.z)));
          if (max(abs(portoLocal.x), abs(portoLocal.y)) < ${PORTO_HALF.toFixed(1)}) discard;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 terrainWorld = vPortoTerrainXZ;
        float turf = max(diffuseColor.g - max(diffuseColor.r, diffuseColor.b), 0.);
        float landMask = smoothstep(.014, .12, turf);
        float patches = sin(terrainWorld.x * .125 + sin(terrainWorld.y * .047) * 1.9);
        patches *= sin(terrainWorld.y * .093 - terrainWorld.x * .023);
        float grains = texture2D(terrainGrain, terrainWorld / 18.).r - .5;
        float grainFade = 1. - smoothstep(90., 450., length(vViewPosition));
        vec3 litter = mix(vec3(.96, .9, .79), vec3(1.03, .99, .94), patches * .5 + .5);
        diffuseColor.rgb *= (1. + patches * .085 + grains * .17 * grainFade) * mix(vec3(1.), litter, landMask);
      `);
  };

  const roadHighway = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hwyTex,
    roughness: 0.84,
    roughnessMap: asphaltRoughness,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const roadArterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadTex,
    roughness: 0.86,
    roughnessMap: asphaltRoughness,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const roadBridge = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    map: roadTex,
    roughness: 0.8,
    roughnessMap: asphaltRoughness,
    metalness: 0.08,
  });

  const roadPad = new THREE.MeshStandardMaterial({
    color: 0x333a44,
    roughness: 0.88,
    roughnessMap: asphaltRoughness,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const roadStone = new THREE.MeshStandardMaterial({
    color: 0xbeb09d,
    map: settsTex,
    roughness: 0.95,
    roughnessMap: asphaltRoughness,
  });
  const roadDirt = new THREE.MeshStandardMaterial({
    color: 0x917656,
    roughness: 0.98,
  });

  const bridgeWall = new THREE.MeshStandardMaterial({
    color: 0xd6d3d1,
    roughness: 0.72,
    metalness: 0.1,
  });

  const bridgePier = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.85,
    metalness: 0.05,
  });

  // Shore depth cues and surf share the host coastline. Surface waves are visual only.
  const coastTexture = createCoastalDistanceTexture();
  const oceanUniforms = { uTime: { value: 0 } };
  const ocean = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.27,
    metalness: 0.0,
  });
  ocean.onBeforeCompile = shader => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uCoast = { value: coastTexture };
    shader.vertexShader = 'varying vec2 vOceanPosition;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvOceanPosition = position.xz;',
    );
    shader.fragmentShader = 'uniform float uTime;\nuniform sampler2D uCoast;\nvarying vec2 vOceanPosition;\n' + shader.fragmentShader
      .replace('#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
        vec2 p = vOceanPosition;
        float depth = length(vViewPosition);
        float nearDetail = 1.0 - smoothstep(75.0, 450.0, depth);
        float swellPhase = dot(p, vec2(0.19, 0.07)) - uTime * 1.65 + sin(p.y * 0.029) * 1.9;
        float chopPhase = dot(p, vec2(-0.32, 0.37)) - uTime * 2.8 + sin(p.x * 0.054) * 2.1;
        float ripplePhase = dot(p, vec2(1.28, 0.83)) + uTime * 4.0;
        float swell = cos(swellPhase) * (1.0 - smoothstep(0.25, 2.0, fwidth(swellPhase)));
        float chop = cos(chopPhase) * (1.0 - smoothstep(0.25, 2.0, fwidth(chopPhase)));
        float ripples = cos(ripplePhase) * (1.0 - smoothstep(0.25, 2.0, fwidth(ripplePhase)));
        vec2 tilt = nearDetail * (vec2(0.048, 0.018) * swell + vec2(-0.030, 0.034) * chop
                  + 0.045 * vec2(0.78, 0.53) * ripples);
        vec3 waveNormal = normalize(vec3(tilt.x, 1.0, tilt.y));
        normal = normalize(mat3(viewMatrix) * waveNormal);
        float fresnel = pow(1.0 - max(0.0, dot(normal, normalize(vViewPosition))), 4.0);
        vec2 coastUv = ((p + 10000.) / 20000. * ${COAST_FIELD_SIZE - 1}. + .5) / ${COAST_FIELD_SIZE}.;
        float seaDistance = (160. - texture2D(uCoast, coastUv).r * 255.) / .65;
        float shelf = (1. - smoothstep(5., 130., seaDistance)) * smoothstep(-20., 0., seaDistance);
        float shoal = (sin(p.x * .24 + p.y * .17 + sin(p.y * .36) * 1.5) * .5 + .5) * nearDetail;
        vec3 shallows = mix(vec3(.06, .30, .26), vec3(.20, .43, .32), shoal * .52);
        diffuseColor.rgb = mix(diffuseColor.rgb, shallows, shelf * .72);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.19, .30, .36), fresnel * .54);
        float surfPhase = seaDistance * .52 + uTime * 2.05 + sin(p.x * .14 + p.y * .08) * .85;
        float crest = sin(surfPhase) * .5 + .5;
        float broken = .53 + .47 * sin(p.x * .59 - p.y * .31 + sin(p.y * .45)) * cos(p.y * .42 + p.x * .32);
        float surfRange = smoothstep(-3., 1.8, seaDistance) * (1. - smoothstep(5., 15., seaDistance));
        float surf = surfRange * nearDetail * smoothstep(.69, .96, crest) * broken;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .78, .72), surf * .75);
      `);
  };
  ocean.userData.uniforms = oceanUniforms;

  const inlandWater = new THREE.MeshStandardMaterial({
    color: 0x0ea5a4,
    roughness: 0.12,
    metalness: 0.28,
    transparent: true,
    opacity: 0.88,
  });

  const stuccoWall = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: stuccoTex,
    normalMap: stuccoSurface.normal,
    normalScale: new THREE.Vector2(0.36,0.36),
    roughnessMap: stuccoSurface.roughness,
    roughness: 0.99,
    metalness: 0.0,
  });

  const terracottaRoof = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: terracottaTex,
    normalMap: roofSurface.normal,
    normalScale: new THREE.Vector2(0.42,0.42),
    roughnessMap: roofSurface.roughness,
    roughness: 0.99,
    metalness: 0.0,
  });

  const modernGlass = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: facadeTex,
    roughness: 0.22,
    metalness: 0.55,
  });

  const darkTrim = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.35,
  });

  const warehouseHull = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.68,
    metalness: 0.22,
  });

  const palmTrunk = new THREE.MeshStandardMaterial({
    color: 0x8b6f4e,
    roughness: 0.92,
    metalness: 0.0,
  });

  const palmFrond = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 0.74,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const rainforestTrunk = new THREE.MeshStandardMaterial({
    color: 0x5c4033,
    roughness: 0.95,
    metalness: 0.0,
  });

  const rainforestCrown = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
  });

  const rock = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
  });

  const runway = new THREE.MeshStandardMaterial({
    color: 0x262b33,
    map: roadTex,
    roughness: 0.82,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const allTextures = [coastTexture, hwyTex, roadTex, bumpTex, facadeTex, terracottaTex, asphaltRoughness, stuccoTex,
    stuccoSurface.normal, stuccoSurface.roughness, roofSurface.normal, roofSurface.roughness, settsTex];
  const allMaterials = [
    terrain,
    roadHighway,
    roadArterial,
    roadBridge,
    roadPad,
    roadStone,
    roadDirt,
    bridgeWall,
    bridgePier,
    ocean,
    inlandWater,
    stuccoWall,
    terracottaRoof,
    modernGlass,
    darkTrim,
    warehouseHull,
    palmTrunk,
    palmFrond,
    rainforestTrunk,
    rainforestCrown,
    rock,
    runway,
  ];

  return {
    terrain,
    roadHighway,
    roadArterial,
    roadBridge,
    roadPad,
    roadStone,
    roadDirt,
    bridgeWall,
    bridgePier,
    ocean,
    inlandWater,
    stuccoWall,
    terracottaRoof,
    modernGlass,
    darkTrim,
    warehouseHull,
    palmTrunk,
    palmFrond,
    rainforestTrunk,
    rainforestCrown,
    rock,
    runway,
    dispose: () => {
      allTextures.forEach((t) => t.dispose());
      allMaterials.forEach((m) => m.dispose());
    },
  };
}
