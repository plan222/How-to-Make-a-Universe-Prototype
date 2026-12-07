// 패널에 쓰는 아이콘도 판과 같은 셰이더로 한 번 그려 이미지로 쓴다. 같은 자원은 어디서나 같은 모양이다.
import type { Res } from '../core/data';
import { hasOutput, inPorts, outSide, portSide, type Device } from '../core/design';
import { Renderer, type Tile } from './renderer';
import { RES_COLOR, deviceLook, resIcon, rgb } from './colors';

let shared: Renderer | null = null;
const cache = new Map<string, string>();
function shot(key: string, tile: Omit<Tile, 'x' | 'y'>, margin: number): string {
  let url = cache.get(key);
  if (!url) {
    shared ??= new Renderer(document.createElement('canvas'));
    shared.resize(128, 128);
    shared.draw({ size: 1, margin, time: 1.3, grid: false, hover: null, wires: [], items: [], tiles: [{ ...tile, x: 0.5 + margin, y: 0.5 + margin }] });
    cache.set(key, (url = shared.canvas.toDataURL()));
  }
  return url;
}
export const resImage = (r: Res) => shot(r, { scale: 1, icon: resIcon(r), color: rgb(RES_COLOR[r]), act: 1, kind: 2 }, 0);
export function portsOf(d: Device): [number, number, number, number] {
  const p: [number, number, number, number] = [0, 0, 0, 0];
  for (const q of inPorts(d)) p[portSide(d, q)] = 1;
  if (hasOutput(d)) p[outSide(d)] = 2;
  return p;
}
export function deviceImage(d: Device, out: Res | null = null): string {
  const look = deviceLook(d, out);
  return shot(`${d.kind},${look.color}`, { scale: 1, icon: look.icon, color: rgb(look.color), act: 1, kind: d.kind.startsWith('manual') ? 1 : 0, ports: portsOf(d) }, 0.06);
}
