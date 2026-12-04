import { populateChunk } from './worldPopulator';

interface PopulationRequest { key: string; cx: number; cz: number; size: number }
const worker = self as unknown as {
  addEventListener(type: 'message', callback: (event: MessageEvent<PopulationRequest>) => void): void;
  postMessage(message: unknown): void;
};
worker.addEventListener('message', ({ data }) => {
  try {
    worker.postMessage({ key:data.key,population:populateChunk(data.cx,data.cz,data.size) });
  } catch (error) {
    worker.postMessage({ key:data.key,error:String(error) });
  }
});
