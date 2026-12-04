import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

type E46Level = 'player' | 'cabin' | 'traffic-near' | 'traffic-far';
const models = new Map<E46Level,Promise<THREE.Group>>();
const images = new Map<string,Promise<THREE.Texture>>();
const loader = new GLTFLoader();
loader.register(parser => {
  const load=parser.loadImageSource.bind(parser);
  parser.loadImageSource=(index,imageLoader)=>{
    const uri=parser.json.images[index]?.uri;
    if (!uri) return load(index,imageLoader);
    const key=new URL(uri,parser.options.path).href;
    let image=images.get(key);
    if (!image) {
      image=load(index,imageLoader).catch(error=>{images.delete(key);throw error;});
      images.set(key,image);
    }
    return image.then(texture=>texture.clone());
  };
  return {name:'E46 shared paint texture'};
});

export function loadE46(level: E46Level): Promise<THREE.Group> {
  let model=models.get(level);
  if (!model) {
    const base=new URL('./assets/e46/',document.baseURI);
    model=loader.loadAsync(new URL(level+'.glb',base).href).then(data=>data.scene)
      .catch(error=>{models.delete(level);throw error;});
    models.set(level,model);
  }
  return model;
}
