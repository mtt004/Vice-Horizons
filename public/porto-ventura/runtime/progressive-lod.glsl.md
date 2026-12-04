# Progressive LOD shader integration (GLSL ES 3.00)

The loader binds 32-byte packed vertices. Slots 6 and 7 are unsigned bytes (not normalized), in existing padding at offsets 15 and 19. Slot 0 position is in world coordinates; slot 5 is an instance translation (default zero). Do not treat `_PV_LOD` as a texture coordinate or remove it when converting GLBs. For a third-party loader, access the `_PV_LOD` VEC4 attribute from GLTF and bind its two components equivalently. Core geometry has code zero.

Vertex hook:
```glsl
layout(location=6) in float pvErrorCode;
layout(location=7) in float pvPhase;
uniform float pvFocal,pvDetailScale;
out float pvComponent;
// within main, worldPos includes instance translation, eye is camera world position
float er=.02*exp2(pvErrorCode/32.);
float px=er*pvFocal*pvDetailScale/(max(.25,length(worldPos-eye))*(.8+.4*pvPhase/255.));
pvComponent=pvErrorCode<.5?1.:max(1.-smoothstep(6.,15.,length(worldPos-eye)),smoothstep(1.,3.4,px));
```

Fragment hook (before expensive texture/lighting work):
```glsl
in float pvComponent;
uniform float pvMix,pvProxy;
float pvNoise(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
// inside main
float mask=pvNoise(floor(gl_FragCoord.xy));
if(pvProxy>.5){if(mask<pvMix)discard;}else{if(mask>=pvMix)discard;}
if(pvNoise(floor(gl_FragCoord.xy)+vec2(47.,19.))>=pvComponent)discard;
```

Keep depth writes and opaque blending. Paired proxy and core must have the same blend value and screen-space mask. A proxy at blend 0 is fully present; core at 0 is absent. At blend 1 the inverse holds. Additive layers use their own fade clamped by the parent's fade, never replace the structural geometry. Optional components use a second independent screen-space mask. Use the same focal length in pixels (`viewportHeight/(2*tan(verticalFov/2))`) across all draws. Skip groups with `maxError > 0` when `maxError*focal*scale/(max(.25,distanceToGroupBounds)*.8) < 1`. Use conservative frustum culling. For shadow maps, the demo uses the same complementary mask in shadow-map pixel coordinates, skipping optional detail casters; shadow update cadence is still V15-like.

This is additive component refinement plus HLOD crossfade, not continuous mesh geomorphing. Extents are error estimates; no simplification Hausdorff guarantee. Some structural window recesses remain part of core geometry to avoid holes. Shader dither can be visible without temporal anti-aliasing.
