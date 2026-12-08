import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { CostRes, Res } from '../core/data';
import type { Device } from '../core/design';
import { fmt } from '../core/format';
import { RES_COLOR, chipText } from '../render/colors';
import { deviceImage, resImage } from '../render/icons';
import { store } from '../app/store';
import { px } from './px';

export const num = (x: number) => fmt(x, store.settings.notation);
export function ResIcon({ res, size = 22 }: { res: CostRes; size?: number }) {
  if (res === 'any_quark') return <span class="ri both"><ResIcon res="up_quark" size={size} /><ResIcon res="down_quark" size={size} /></span>;
  if (res === 'energy') return <svg class="ri" width={size} height={size} viewBox="0 0 24 24"><path d="M13.5 2 5 13.5h5.5L9 22l9.5-12.5H13z" fill="#ffd84a" /></svg>;
  const t = chipText(res);
  return t ? <span class="ri chip" style={px({ width: size * 0.92, height: size * 0.92, fontSize: size * 0.46, '--c': RES_COLOR[res] })}>{t}</span>
    : <img class="ri" src={resImage(res)} width={size} height={size} alt="" draggable={false} />;
}
export const DeviceIcon = ({ d, out, size = 52 }: { d: Device; out?: Res | null; size?: number }) => (
  <span class="di" style={px({ width: size, height: size })}><img src={deviceImage(d, out)} width={size} height={size} alt="" draggable={false} />{d.kind === 'warp' && <b style={px({ fontSize: size * 0.22 })}>{d.design!.tier}</b>}</span>
);
export const Cost = ({ list }: { list: { res: CostRes; amount: number; have?: number }[] }) => (
  <span class="cost">{list.map((c) => (
    <span key={c.res} class={c.have !== undefined && c.have < c.amount * (1 - 1e-12) ? 'lack' : ''}>
      <ResIcon res={c.res} size={16} />{c.res !== 'energy' && c.have !== undefined ? `${num(c.have)} / ` : ''}{num(c.amount)}
    </span>
  ))}</span>
);
/** 새로 나타날 때만 미끄러져 들어온다 (UI U4) */
export const Reveal = ({ from = 'left', children, class: c = '' }: { from?: 'left' | 'top' | 'bottom'; children: ComponentChildren; class?: string }) => {
  const [cls] = useState(() => (store.booted ? `reveal reveal-${from}` : ''));
  return <div class={`${c} ${cls}`}>{children}</div>;
};
