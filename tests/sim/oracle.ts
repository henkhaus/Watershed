/**
 * Runs the real prototype script (reference/prototype-v0.html) in Node, with the DOM and
 * three.js replaced by inert stubs, so tests can compare the port against the ground truth.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** An object that accepts any property read, write, call or construction and does nothing. */
function stub(): any {
  const store: Record<string | symbol, unknown> = {};
  return new Proxy(function () {}, {
    get(_t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (!(p in store)) store[p] = stub();
      return store[p];
    },
    set(_t, p, v) {
      store[p] = v;
      return true;
    },
    has: () => true,
    apply: () => stub(),
    construct: () => stub(),
  });
}

export interface OracleSett {
  id: number;
  type: string;
  name: string;
  k: number;
  pop: number;
  cap: number;
  tier: number;
  links: number;
  rail: boolean;
  hw: boolean;
  ruin: boolean;
  lifts: number[] | null;
  el: { textContent: unknown };
}

export interface Oracle {
  H: Float32Array;
  HD: Float32Array;
  F: Float32Array;
  ACC: Float32Array;
  RAIN: Float32Array;
  WL: Float32Array;
  CV: Float32Array;
  SUIT: Float32Array;
  REC: Int32Array;
  KIND: Uint8Array;
  FEAT: Uint8Array;
  DW: Uint8Array;
  ROAD: Uint8Array;
  RAILC: Uint8Array;
  FARM: Uint8Array;
  BUILT: Uint8Array;
  setts: OracleSett[];
  EDGES: Map<number, number>;
  RAILS: Map<number, number>;
  log: string[];
  year(): number;
  /**
   * Start a world. The port's terrain shape differs from the prototype's on purpose (see
   * docs/SIM_SPEC.md), so the port's generated heights are handed in and everything after
   * generation is compared.
   */
  newWorld(seed: number, heights: Float32Array): void;
  /** One history tick followed by the per-frame building refresh. */
  step(): void;
  setClimate(windB: number, rainK: number, tempK: number): void;
  beginStroke(tool: string, gx: number, gz: number, size: number, str: number): void;
  moveStroke(gx: number, gz: number): void;
  sculpt(dt: number): void;
  endStroke(): void;
  undo(): void;
  weather(rngSeed: number, n: number): void;
  restart(): void;
  biomeName(k: number): string;
}

export function loadOracle(): Oracle {
  const path = fileURLToPath(new URL('../../reference/prototype-v0.html', import.meta.url));
  const html = readFileSync(path, 'utf8');
  const m = html.match(/<script>\n([\s\S]*?)<\/script>/);
  if (!m) throw new Error('prototype script not found');
  let code = m[1];

  const must = (from: string, to: string) => {
    if (!code.includes(from)) throw new Error('prototype changed, cannot patch: ' + from);
    code = code.split(from).join(to);
  };
  // Capture the event log, including the lines that special settlements write straight to the feed.
  must('function log(m){', "function log(m){if(m)__X.log.push(year+' '+m);");
  must("feed[0]=year+' · ", "__X.log[__X.log.length]=feed[0]=year+' ");
  // Expose the internals instead of starting the frame loop.
  must(
    'sliderLabels();placeCam();requestAnimationFrame(frame);newWorld(20261204);',
    `Object.assign(__X,{H,HD,F,ACC,RAIN,WL,CV,SUIT,REC,KIND,FEAT,DW,ROAD,RAILC,FARM,BUILT,setts,EDGES,RAILS,biomeName,
      year:()=>year,
      newWorld(s,h){windB=270;rainK=.8;tempK=.6;generate(s);H.set(h);resetHistory();fullUpdate();undo.length=0;__X.log.length=0},
      step(){tick();if(dirty.size)applyDirty()},
      setClimate(w,r,t){windB=w;rainK=r;tempK=t;fullUpdate()},
      beginStroke(t,gx,gz,size,str){tool=t;$('size').value=size;$('str').value=str;hit={x:gx-HALF,z:gz-HALF};beginStroke()},
      moveStroke(gx,gz){hit={x:gx-HALF,z:gz-HALF}},
      sculpt(dt){sculpt(dt)},
      endStroke(){stroke=false;fullUpdate()},
      undo(){H.set(undo.pop());fullUpdate()},
      weather(seed,n){pushUndo();droplets(n,rng(seed));fullUpdate()},
      restart(){resetHistory();__X.log.length=0}});`,
  );

  const els: Record<string, any> = {};
  const document = {
    getElementById: (id: string) => (els[id] ??= stub()),
    createElement: () => stub(),
  };
  const X: any = { log: [] };
  const noop = () => 0;
  const run = new Function(
    '__X',
    'document',
    'THREE',
    'addEventListener',
    'requestAnimationFrame',
    'setTimeout',
    'clearTimeout',
    'innerWidth',
    'innerHeight',
    'performance',
    code,
  );
  run(X, document, stub(), noop, noop, noop, noop, 1440, 900, { now: () => 0 });
  return X as Oracle;
}

export function oracleSettlementList(o: Oracle): string {
  return o.setts
    .map((s) => {
      const label = typeof s.el.textContent === 'string' ? s.el.textContent : '';
      const ruinKind = !s.ruin ? '' : label.includes('ghost') ? 'ghost' : 'ruins';
      return [
        s.id,
        s.type,
        s.name,
        s.k,
        s.pop,
        s.cap,
        s.tier,
        s.links,
        s.rail,
        s.hw,
        ruinKind,
        s.lifts ? s.lifts.join('/') : '',
      ].join(',');
    })
    .join(';');
}
