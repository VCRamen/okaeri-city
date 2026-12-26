// 復興の進み具合。時刻と操作を受け取り、次の状態を返す。画面には触れない。

import type { Route } from './walk-graph.ts';

/** 施設ごとの決まり */
export interface FacilityRule {
  readonly id: string;
  readonly district: string;
  /** 電気を送ってもらう施設の id。自分の電源で動ける施設では null。 */
  readonly source: string | null;
  /** 修理に使う部品の数 */
  readonly parts: number;
  /** 動かすと増える電力。正なら供給が増え、負なら使用量が増える。 */
  readonly power: number;
  /** 動いている間、every 秒ごとに parts 個の部品が届く。 */
  readonly yields: { readonly every: number; readonly parts: number } | null;
  /** 動かすと、残っている資材の場所が分かるか */
  readonly showsSupplies?: boolean;
}

/** 道ばたに残された資材。一度だけ受け取れる。 */
export interface SupplyRule {
  readonly id: string;
  readonly parts: number;
}

/** 未接続、通電済み・要修理、稼働中 */
export type FacilityState = 'dark' | 'powered' | 'running';

export interface FacilityStatus {
  readonly state: FacilityState;
  /** 電気を送っている道。接続元から施設へ向かう。 */
  readonly cable: Route | null;
  /** 部品の入荷を、この時刻（ミリ秒）の分まで数え終えた。 */
  readonly settled: number;
  /** これまでに届いた部品の数 */
  readonly made: number;
}

/** 地区が復興したときの様子 */
export interface Restoration {
  /** 復興した日時（ミリ秒） */
  readonly at: number;
  /** 最後に直した施設の id */
  readonly last: string;
}

export interface Progress {
  readonly rules: readonly FacilityRule[];
  readonly supplies: readonly SupplyRule[];
  readonly parts: number;
  readonly status: ReadonlyMap<string, FacilityStatus>;
  /** 電気を送った施設の id。送った順。 */
  readonly wired: readonly string[];
  /** そばを通って見つけた、資材と街の記録の id */
  readonly seen: ReadonlySet<string>;
  /** 受け取った資材の id */
  readonly taken: ReadonlySet<string>;
  /** 読んだ街の記録の id。読んだ順。 */
  readonly found: readonly string[];
  /** 復興した地区の id と、そのときの様子。復興した順。 */
  readonly restored: ReadonlyMap<string, Restoration>;
}

/** 施設を動かすのに足りないもの。source は、先に動かす施設の id。 */
export type Obstacle = { readonly kind: 'source'; readonly source: string } | { readonly kind: 'parts' | 'power'; readonly short: number };

export const FIRST_PARTS = 5;
/** 離れていた間の入荷は、この長さ（ミリ秒）の分まで数える。 */
const LONGEST_AWAY = 8 * 60 * 60 * 1000;

export function begin(rules: readonly FacilityRule[], supplies: readonly SupplyRule[]): Progress {
  return {
    rules,
    supplies,
    parts: FIRST_PARTS,
    status: new Map(rules.map(({ id, source }) => [id, { state: source === null ? 'powered' : 'dark', cable: null, settled: 0, made: 0 }])),
    wired: [],
    seen: new Set(),
    taken: new Set(),
    found: [],
    restored: new Map(),
  };
}

export const ruleOf = ({ rules }: Progress, id: string): FacilityRule => rules.find((rule) => rule.id === id)!;

export const isRunning = ({ status }: Progress, id: string) => status.get(id)!.state === 'running';

function change(progress: Progress, id: string, next: Partial<FacilityStatus>, parts = progress.parts): Progress {
  return { ...progress, parts, status: new Map(progress.status).set(id, { ...progress.status.get(id)!, ...next }) };
}

/** 使っている電力と、供給できる電力。どちらも稼働中の施設から求める。 */
export function powerOf(progress: Progress): { used: number; supply: number } {
  const running = progress.rules.filter(({ id }) => isRunning(progress, id));
  const sum = (sign: number) => running.reduce((total, { power }) => total + Math.max(0, sign * power), 0);
  return { used: sum(-1), supply: sum(1) };
}

/** 接続元が動いていて、電気を送れるか */
export function canConnect(progress: Progress, id: string): boolean {
  const { source } = ruleOf(progress, id);
  return progress.status.get(id)!.state === 'dark' && source !== null && isRunning(progress, source);
}

/** 施設を動かすのに足りないもののうち、先に解決するもの。何も足りていれば null。 */
export function obstacleTo(progress: Progress, id: string): Obstacle | null {
  const { source, parts, power } = ruleOf(progress, id);
  if (source !== null && !isRunning(progress, source)) return { kind: 'source', source };
  if (progress.parts < parts) return { kind: 'parts', short: parts - progress.parts };
  const { used, supply } = powerOf(progress);
  const spare = supply - used + power;
  return spare < 0 ? { kind: 'power', short: -spare } : null;
}

/** 接続元からの道に沿って電気を送る。部品は使わない。送れないときは何も変わらない。 */
export function connect(progress: Progress, id: string, cable: Route): Progress {
  return canConnect(progress, id) ? { ...change(progress, id, { state: 'powered', cable }), wired: [...progress.wired, id] } : progress;
}

/**
 * 部品を使って施設を動かす。入荷は、この時刻から数え始める。直せないときは何も変わらない。
 * 地区の最後の1か所だったら、復興した日時と最後に直した施設も一緒に残す。
 */
export function repair(progress: Progress, id: string, now: number): Progress {
  if (progress.status.get(id)!.state !== 'powered' || obstacleTo(progress, id)) return progress;
  const { parts, district } = ruleOf(progress, id);
  const next = change(progress, id, { state: 'running', settled: now }, progress.parts - parts);
  return isRestored(next, district) ? { ...next, restored: new Map(next.restored).set(district, { at: now, last: id }) } : next;
}

/** 資材や街の記録の、そばを通って気づいたことを残す。 */
export function discover(progress: Progress, id: string): Progress {
  return progress.seen.has(id) ? progress : { ...progress, seen: new Set(progress.seen).add(id) };
}

/** 資材の場所が分かっているか。そばを通ったか、場所を教えてくれる施設が動いていれば分かる。 */
export function isLocated(progress: Progress, id: string): boolean {
  return progress.seen.has(id) || progress.rules.some((rule) => rule.showsSupplies && isRunning(progress, rule.id));
}

/** 資材を受け取る。同じものは2度受け取れない。 */
export function take(progress: Progress, id: string): Progress {
  const supply = progress.supplies.find((rule) => rule.id === id);
  if (!supply || progress.taken.has(id)) return progress;
  return { ...progress, parts: progress.parts + supply.parts, taken: new Set(progress.taken).add(id) };
}

/** 街の記録を読んだことを残す。 */
export function read(progress: Progress, id: string): Progress {
  return progress.found.includes(id) ? progress : { ...progress, found: [...progress.found, id] };
}

/** now までに届いた部品を受け取る。1周期に満たない時間は、次に数える分へ残す。 */
export function receive(progress: Progress, now: number): Progress {
  let next = progress;
  for (const { id, yields } of progress.rules) {
    if (!yields || !isRunning(progress, id)) continue;
    const { settled, made } = progress.status.get(id)!;
    const period = yields.every * 1000;
    // 時計が戻ったときは負になり、何も届かず、数え終えた時刻も戻らない
    const elapsed = Math.min(now - settled, LONGEST_AWAY);
    const cycles = Math.floor(elapsed / period);
    if (cycles < 1) continue;
    const arrived = cycles * yields.parts;
    next = change(next, id, { settled: now - (elapsed - cycles * period), made: made + arrived }, next.parts + arrived);
  }
  return next;
}

/** 次に部品が届くまでの秒数。部品を作っていなければ null。 */
export function untilArrival(progress: Progress, id: string, now: number): number | null {
  const { yields } = ruleOf(progress, id);
  if (!yields || !isRunning(progress, id)) return null;
  return Math.min(yields.every, Math.max(0, yields.every - (now - progress.status.get(id)!.settled) / 1000));
}

/** いちばん早い入荷までの秒数。部品を作る施設が動いていなければ null。 */
export function untilNextArrival(progress: Progress, now: number): number | null {
  const waits = progress.rules.map(({ id }) => untilArrival(progress, id, now)).filter((wait) => wait !== null);
  return waits.length > 0 ? Math.min(...waits) : null;
}

/** 地区の中で動いている施設の数と、施設の総数 */
export function countRunning(progress: Progress, district: string): { running: number; total: number } {
  const own = progress.rules.filter((rule) => rule.district === district);
  return { running: own.filter(({ id }) => isRunning(progress, id)).length, total: own.length };
}

export function isRestored(progress: Progress, district: string): boolean {
  const { running, total } = countRunning(progress, district);
  return running === total;
}
