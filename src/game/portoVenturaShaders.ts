// Porto Ventura's screen-space component refinement and complementary
// proxy mask, adapted to the host camera, tone mapping, and fog.
export const portoVertex = `
#include <fog_pars_vertex>
attribute vec3 pvNormalByte;
attribute vec3 pvColorByte;
attribute vec2 pvFeature;
attribute float pvMaterialId;
attribute vec3 pvInstanceOffset;
uniform float pvFocal;
uniform float pvDetailScale;
varying vec3 pvColor, pvNormal, pvLocal, pvWorld;
varying vec2 pvUV;
flat varying float pvSurface;
varying float pvComponent;
void main() {
  pvLocal = position + pvInstanceOffset;
  pvUV = uv;
  pvColor = pvColorByte;
  pvNormal = normalize(mat3(modelMatrix) * (pvNormalByte * (255.0 / 127.0) - 1.0));
  pvSurface = pvMaterialId;
  vec4 worldPosition = modelMatrix * vec4(pvLocal, 1.0);
  pvWorld = worldPosition.xyz;
  float distanceToEye = max(.25, length(pvWorld - cameraPosition));
  float extent = .02 * exp2(pvFeature.x / 32.0);
  float pixels = extent * pvFocal * pvDetailScale / (distanceToEye * (.8 + .4 * pvFeature.y / 255.0));
  pvComponent = pvFeature.x < .5 ? 1.0 :
    max(1.0 - smoothstep(6.0, 15.0, distanceToEye), smoothstep(1.0, 3.4, pixels));
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const portoFragment = `
#include <fog_pars_fragment>
varying vec3 pvColor, pvNormal, pvLocal, pvWorld;
varying vec2 pvUV;
flat varying float pvSurface;
varying float pvComponent;
uniform float pvMix, pvProxy, pvDaylight, pvTime, pvTextured, pvNormals;
uniform sampler2D pvAlbedo, pvRoughness;
uniform vec3 pvSun, pvSunColor;
uniform vec3 pvLamps[6], pvBeamOrigin;
uniform vec2 pvBeamDirection;
uniform float pvLampCount, pvBeamStrength, pvEyeGround;

float screenMask(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))));
}

float variation(vec2 p) {
  vec2 base = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(screenMask(base), screenMask(base + vec2(1.,0.)), f.x),
    mix(screenMask(base + vec2(0.,1.)), screenMask(base + vec2(1.)), f.x), f.y);
}

void main() {
  // The island ocean owns sea level. The supplied canal is raised 6 cm and keeps its own finish.
  if (pvSurface > .5 && pvSurface < 1.5 && abs(pvLocal.y) < .035) discard;
  vec2 pixel = floor(gl_FragCoord.xy);
  float mask = screenMask(pixel);
  if (pvProxy > .5 ? mask < pvMix : mask >= pvMix) discard;
  if (screenMask(pixel + vec2(47., 19.)) >= pvComponent) discard;

  vec3 color = pow(pvColor, vec3(2.2));
  vec3 n = normalize(pvNormal);
  if (!gl_FrontFacing) n = -n;
  float daylight = clamp(pvDaylight, 0.0, 1.0);
  float roughness = .92;
  if (pvTextured > .5 && pvSurface >= 2. && pvSurface < 14.) {
    float id = floor(pvSurface) - 2.;
    vec2 tileSize = vec2(4., 3.);
    vec2 atlasUV = (vec2(mod(id, 4.), floor(id / 4.)) + (.008 + .984 * fract(pvUV))) / tileSize;
    vec2 gradX = dFdx(pvUV) * .984 / tileSize;
    vec2 gradY = dFdy(pvUV) * .984 / tileSize;
    vec3 detail = textureGrad(pvAlbedo, atlasUV, gradX, gradY).rgb;
    color *= mix(vec3(1.), detail, pvSurface < 3. ? .5 : .67);
    if (pvNormals > .1) {
      vec3 normalRoughness = textureGrad(pvRoughness, atlasUV, gradX, gradY).rgb;
      roughness = normalRoughness.b;
      vec3 dx = dFdx(pvWorld), dy = dFdy(pvWorld);
      vec2 ux = dFdx(pvUV), uy = dFdy(pvUV);
      vec3 T = dx * uy.y - dy * ux.y, B = dy * ux.x - dx * uy.x;
      float det = ux.x * uy.y - ux.y * uy.x;
      if (abs(det) > .0000001 && dot(T, T) > .0000001 && dot(B, B) > .0000001) {
        vec2 perturbation = (normalRoughness.rg * 2. - 1.) * .41 * pvNormals;
        n = normalize(n + sign(det) * (normalize(T) * perturbation.x + normalize(B) * perturbation.y));
      }
    }
  }
  vec3 viewDirection = normalize(cameraPosition - pvWorld);
  float viewDistance = length(cameraPosition - pvWorld);
  float wall = 1. - smoothstep(.20, .48, abs(n.y));
  float glass = floor(pvSurface) == 8. ? 1. : 0.;
  float windows = 0.;
  float room = 0.;
  if (pvProxy > .5 && wall > .98 && !(pvSurface > .5 && pvSurface < 1.5) && glass < .5) {
    vec2 facade = vec2(dot(pvWorld.xz, normalize(vec2(-n.z, n.x))), pvLocal.y);
    vec2 grid = facade / vec2(3.65, 3.28);
    vec2 bay = abs(fract(grid) - vec2(.5));
    vec2 aa = min(vec2(.19), fwidth(grid));
    windows = (1. - smoothstep(.21 - aa.x, .21 + aa.x, bay.x)) *
      (1. - smoothstep(.29 - aa.y, .29 + aa.y, bay.y)) * (1. - smoothstep(260., 485., viewDistance));
    room = step(.53, screenMask(floor(grid) + floor(pvLocal.xz * .075)));
    color = mix(color, vec3(.035, .052, .060) + smoothstep(.29, .41, fract(grid.y)) * .014, windows * .78);
  }
  float localDetail = 1. - smoothstep(105., 185., viewDistance);
  if (localDetail > .01 && pvSurface >= 2.) {
    float stains = variation(pvLocal.xz * .15 + pvLocal.y * vec2(.09,.22));
    float marks = variation(pvLocal.xz * vec2(.46, .38));
    float street = (1. - wall) * (pvSurface < 3. ? 1. : .28);
    float baseDirt = wall * (1. - smoothstep(.0, 1.6, pvWorld.y - pvEyeGround));
    color *= mix(1., .87 + .22 * stains - (.22 * street + .10 * baseDirt) * (1. - marks), localDetail);
  }
  float diffuse = max(dot(n, pvSun), 0.);
  float skyFill = .42 + .58 * max(0., n.y * .72 + .28);
  vec3 ambient = vec3(.24, .29, .35) * mix(.19, 1.65, daylight) * skyFill;
  vec3 light = ambient + pvSunColor * daylight * (.17 + .62 * diffuse);
  vec3 base = color;
  color *= light;
  vec3 halfway = normalize(pvSun + viewDirection);
  float shine = 1. - roughness;
  color += pvSunColor * daylight * pow(max(dot(n, halfway), 0.), mix(11., 89., shine)) * shine * .15;
  if (glass > .5) {
    vec3 reflected = reflect(-viewDirection, n);
    float horizon = smoothstep(-.19, .32, reflected.y);
    float fresnel = pow(1. - clamp(abs(dot(n, viewDirection)), 0., 1.), 3.);
    color += mix(vec3(.045,.057,.056), vec3(.22,.40,.57), horizon) * daylight * (.20 + .65 * fresnel);
    if (fract(pvSurface) > .15) color += (1. - daylight) * vec3(.30,.15,.064);
  }
  color += windows * room * (1. - daylight) * vec3(.32,.165,.058);
  if (localDetail > .01 && pvLampCount > .5) {
    for (int i = 0; i < 6; i++) {
      if (float(i) >= pvLampCount) break;
      vec3 ray = pvLamps[i] - pvWorld;
      float distanceSquared = dot(ray, ray);
      float pool = 1. - smoothstep(4., 77., distanceSquared);
      if (pool > 0.) color += base * vec3(1.23,.74,.32) * pool * pool *
        (.26 + .74 * max(0., dot(n, ray) * inversesqrt(max(.05,distanceSquared)))) * (1. - daylight);
    }
  }
  if (pvBeamStrength > .002 && localDetail > .01) {
    vec3 rel = pvWorld - pvBeamOrigin;
    float forward = dot(pvBeamDirection, rel.xz);
    float side = abs(dot(vec2(-pvBeamDirection.y,pvBeamDirection.x), rel.xz));
    float spread = 1.1 + max(0., forward) * .25;
    float cone = (1. - smoothstep(spread*.44, spread, side)) * smoothstep(-.5, 3., forward)
      * (1. - smoothstep(18., 62., forward));
    float ground = 1. - smoothstep(.8, 3.75, abs(rel.y));
    color += base * vec3(1.25,1.08,.79) * cone * ground * pvBeamStrength * (.42 + .58 * abs(n.y));
  }
  if (pvSurface > .5 && pvSurface < 1.5) {
    vec2 p = pvLocal.xz;
    float swell = cos(dot(p, vec2(.23, .39)) - pvTime * 1.45);
    float chop = cos(dot(p, vec2(-.39, .21)) + pvTime * 1.70);
    vec3 waveNormal = normalize(vec3(swell * .032, 1., chop * .033));
    float highlight = pow(max(dot(waveNormal, halfway), 0.), 90.);
    color *= 1. + .11 * swell + .06 * chop;
    color += highlight * pvSunColor * daylight * .16;
  }
  gl_FragColor = vec4(color, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;
