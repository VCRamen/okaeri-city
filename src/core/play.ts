// 1回の遊び。陣取りの状態、仲間と作業力、作業所と鉄骨、駅と線路、建物ごとの修理をまとめて持ち、画面からの操作を受け取る。画面には触れない。

import { Beacon } from './beacon.ts';
import { BALANCE } from './balance.ts';
import { JOINS, askPrice, blockPaceOf, crewOf, firstPower, join, planBlock, settle, type BlockPace, type BlockPlan, type Crew, type Homes, type Power, tenth } from './crew.ts';
import { crossingKind, crossingSize } from './crossings.ts';
import { LAMP_SIZE, LAMP_WP, canLight, lampKind, type LampRoad } from './lamp-roads.ts';
import type { Point } from './geo.ts';
import { Railway } from './railway.ts';
import { Job, SIZE_RULES, fittingKindOf, kindOf, sizeOf, type Kind, type Size } from './repair/job.ts';
import { Jobs } from './repair/jobs.ts';
import type { Neighbor, Progress } from './save.ts';
import { asleep, lightLamps, repair, repairCrossing, repairStop, spend, stretch, wake, type Outcome, type Territory } from './territory.ts';
import type { Town } from './town.ts';
import { Trials, clearedIn, topLevelFor } from './trials.ts';
import { Works, canHost, sinceAfter, steelReady, workshopLimit, type Level } from './works.ts';

/** 1棟か、橋かバス停を1つ直した結果 */
export interface Repaired extends Outcome {
  /** 仲間が加わった分と、手で直しきった分の、増えた作業力 */
  readonly wp: number;
}

/** 大仕事の1段を終えた結果 */
export interface TrialDone {
  /** 終えた段の数と、全部の段の数 */
  readonly done: number;
  readonly total: number;
  /** 増えた作業力、部品、鉄骨 */
  readonly wp: number;
  readonly parts: number;
  readonly steel: number;
  /** 最後の段を終えて、街に加わった建物。まだ残りの段があるか、もう直してあった建物なら null。 */
  readonly repaired: Repaired | null;
  /** 強化の上限が、いま上がった先。上がらなければ null。 */
  readonly top: Level | null;
}

/** 直すと増えるもの。選んだときに、直す前から見せる。 */
export interface Gain {
  /** 加わる仲間の数と、それで増える作業力。橋とバス停では 0。 */
  readonly mates: number;
  readonly wp: number;
  /** 部品を使わずに手で直しきると、さらに増える作業力。途中で部品を使ったら 0。 */
  readonly handWp: number;
  /** 作業力の上限と、1時間に戻る量の増える分 */
  readonly limit: number;
  readonly pace: number;
  /** 手で直しきると見つかる部品の数。途中で部品を使ったら 0。 */
  readonly parts: number;
  /** 新しく直せるようになる建物、橋、バス停の数。明かりがまだ届いていなければ、どれも 0。 */
  readonly opened: number;
  readonly crossings: number;
  readonly stops: number;
  /** 直すと一角が自分のものになって、見つかる部品の数。ならなければ 0。 */
  readonly blockParts: number;
  /** 直すと一角の過半数か全棟に届いて、変わる倍率。変わらなければ 1。 */
  readonly blockRate: number;
  /** 直すと、一角の全棟がそろうか */
  readonly fillsBlock: boolean;
  /** 作業所にしたとき、加工1回でできる鉄骨（本）。作業所にできない建物か、まだ一角を取っていなければ 0。 */
  readonly steel: number;
}

/** 修理の対象（site）は、建物か橋かバス停の番号で受け取る。 */
export class Play {
  readonly town: Town;
  /** 作業所と、鉄骨と、強化 */
  readonly works: Works;
  /** 起動基地の強化 */
  readonly beacon: Beacon;
  /** 駅と、隣の駅への線路。駅のない街では null。 */
  readonly railway: Railway | null;
  /** パズルの種類を決めてある建物。建物のIDごと。 */
  private readonly kinds: Readonly<Record<string, Kind>>;
  private state: Territory;
  /** 同じ市区町村の、いまいない街。仲間と作業力、作業所の数と鉄骨を、いっしょに数える。 */
  private others: readonly Neighbor[];
  private readonly jobs: Jobs<number>;
  /** 主人公機が自分で直す大仕事 */
  readonly trials: Trials;
  /** 解きかけの道の灯。次の1本を選ぶと、前の解きかけは捨てる。 */
  private readonly lampJobs: Jobs<string>;
  private lampRoad: LampRoad | null;
  private staff: Crew;
  private held: Power;
  /** いまの日時（ミリ秒）を返す。閉じていた間に戻る作業力も、この時計で数える。 */
  private readonly clock: () => number;

  constructor(town: Town, kinds: Readonly<Record<string, Kind>>, progress: Progress | null = null, clock: () => number = Date.now, neighbors: readonly Neighbor[] = []) {
    this.town = town;
    this.kinds = kinds;
    this.clock = clock;
    this.others = neighbors;
    this.state = progress?.territory ?? asleep(town);
    this.jobs = new Jobs(progress?.jobs);
    this.trials = new Trials(town, progress?.trials);
    this.lampRoad = progress?.lamp?.road ?? null;
    this.lampJobs = new Jobs(progress?.lamp ? [[progress.lamp.road.id, progress.lamp.job]] : []);
    this.works = new Works(town, progress?.works);
    this.beacon = new Beacon(progress?.beacon);
    this.works.wind(clock());
    this.works.top = topLevelFor(this.cleared);
    const station = town.station && town.find(town.station.building);
    this.railway = town.station && station !== null && station !== undefined ? new Railway(town, town.station, station, progress?.railway) : null;
    this.staff = this.crewWith();
    this.held = progress?.power ?? firstPower(this.staff, clock());
    // 駅を直せなかった版では、駅舎も作業所にできた。使った鉄骨を全部戻して、駅に戻す
    if (this.railway) this.closeWorkshop(this.railway.station);
    // 大仕事がなかった版では、天守も作業所にできた
    for (const site of town.trials.keys()) this.closeWorkshop(site);
  }

  get territory(): Territory {
    return this.state;
  }

  get crew(): Crew {
    return this.staff;
  }

  /** いまいない街と、その続き */
  get neighbors(): readonly Neighbor[] {
    return this.others;
  }

  /** この街で repaired の建物が直っているときの、仲間のようす。ほかの街の仲間も数える。 */
  crewWith(repaired: Iterable<number> = this.state.repaired, levels: ReadonlyMap<number, Level> = this.works.levels): Crew {
    return crewOf(this.town, repaired, levels, this.others.map(({ town, progress }): Homes => ({ town, repaired: progress.territory.repaired, levels: progress.works?.levels ?? new Map() })));
  }

  /** 一角の建物が生む、作業力の戻る速さと、いまの倍率 */
  blockPaceOf(block: number, repaired: ReadonlySet<number> = this.state.repaired, levels: ReadonlyMap<number, Level> = this.works.levels): BlockPace {
    return blockPaceOf({ town: this.town, repaired, levels }, block);
  }

  /** ほかの街で取った一角と、ほかの街にある作業所の数 */
  get elsewhere(): { readonly taken: number; readonly workshops: number } {
    const sum = (count: (progress: Progress) => number) => this.others.reduce((total, { progress }) => total + count(progress), 0);
    return { taken: sum(({ territory }) => territory.taken.size), workshops: sum(({ works }) => works?.made.size ?? 0) };
  }

  /** 終えた大仕事の件数。同じ市区町村の、ほかの街の分も数える。 */
  get cleared(): number {
    return this.others.reduce((sum, { town, progress: { trials } }) => sum + clearedIn(town, trials?.done), this.trials.cleared);
  }

  /** 作業力を、いまの時刻まで数え直して返す。小数も含む。 */
  countWp(): number {
    this.held = settle(this.held, this.staff, this.clock());
    return this.held.wp;
  }

  /** 起動基地の配線がつながったとき。まわりの建物に明かりが届く。 */
  wake(): void {
    this.state = wake(this.town, this.state);
  }

  /** 明かりが届いていて、いま直せるか */
  isOpen(site: number): boolean {
    return this.state.open.has(site) || this.state.openCrossings.has(site - this.town.buildings.length) || this.state.openStops.has(this.town.stopOf(site) ?? -1);
  }

  kindOf(site: number): Kind {
    const crossing = this.town.crossingAt(site);
    if (crossing) return crossingKind(crossing);
    if (!this.town.isBuilding(site)) return fittingKindOf(this.town.idOf(site));
    const { id } = this.town.buildings[site]!;
    return this.kinds[id] ?? kindOf(id);
  }

  sizeOf(site: number): Size {
    const crossing = this.town.crossingAt(site);
    if (crossing) return crossingSize(crossing);
    return this.town.isBuilding(site) ? sizeOf(this.town.buildings[site]!.area) : 'small';
  }

  /** 手を付けて、まだ直しきっていないか */
  isStarted(site: number): boolean {
    return this.jobs.savedOf(site) !== null;
  }

  /** すぐ直すのに、あと何個要るか */
  priceOf(site: number): number {
    return SIZE_RULES[this.sizeOf(site)].price - (this.jobs.savedOf(site)?.paid ?? 0);
  }

  /** このまま手で直しきると見つかる部品の数 */
  rewardOf(site: number): number {
    return this.jobs.savedOf(site)?.paid ? 0 : SIZE_RULES[this.sizeOf(site)].reward;
  }

  /** このまま手で直しきると増える作業力。仲間が加わる分があれば、それとは別に増える。 */
  handWpOf(site: number): number {
    return this.jobs.savedOf(site)?.paid ? 0 : BALANCE.handWp[this.sizeOf(site)];
  }

  /** 直すと何が増えるか。territory には、画面に出ている陣地を渡す。 */
  gainOf(site: number, territory: Territory = this.state): Gain {
    const { town } = this;
    const { opened, openedCrossings, openedStops, taken, filled, found } = this.mend(site, territory, 0);
    const isTrial = town.trialAt(site) !== null;
    const own = { parts: isTrial ? 0 : this.rewardOf(site), handWp: isTrial ? 0 : this.handWpOf(site), opened: opened.length, crossings: openedCrossings.length, stops: openedStops.length, blockParts: taken === null ? 0 : found, blockRate: 1, fillsBlock: filled !== null };
    if (!town.isBuilding(site)) return { ...own, mates: 0, wp: 0, limit: 0, pace: 0, steel: 0 };
    const { levels } = this.works;
    const repaired = new Set(territory.repaired).add(site);
    const [before, after] = [this.crewWith(territory.repaired, levels), this.crewWith(repaired, levels)];
    return {
      ...own, mates: after.mates - before.mates, wp: BALANCE.joinWp * (after.mates - before.mates), limit: after.limit - before.limit, pace: tenth(after.pace - before.pace),
      blockRate: taken !== null || filled !== null ? this.blockPaceOf(town.blockOf[site]!, repaired, levels).rate : 1,
      steel: (taken !== null || territory.taken.size + this.elsewhere.taken > 0) && this.isHall(site) ? this.works.yieldOf(site, 1) : 0,
    };
  }

  /** 道の灯を直すと、新しく直せるようになるものと、手で直しきると増える作業力 */
  lampGain(road: LampRoad, territory: Territory = this.state): Gain {
    const { opened, openedCrossings, openedStops } = lightLamps(this.town, territory, road);
    return { mates: 0, wp: 0, handWp: this.lampHandWp(road), limit: 0, pace: 0, parts: 0, opened: opened.length, crossings: openedCrossings.length, stops: openedStops.length, blockParts: 0, blockRate: 1, fillsBlock: false, steel: 0 };
  }

  /** 仲間に頼むのにかかる作業力。橋とバス停は、街をどちらへ広げるかを決める所なので頼めず、大仕事は主人公機が自分で直すので、null になる。 */
  askPriceOf(site: number): number | null {
    return this.town.isBuilding(site) && !this.town.trialAt(site) ? askPrice(this.town, site, this.hubs) : null;
  }

  /** 仲間が道具を受け取れる、作業所と直したバス停。近くの建物ほど、頼むのにかかる作業力が減る。 */
  get hubs(): readonly number[] {
    return [...this.works.workshops, ...[...this.state.litStops].map((stop) => this.town.stopSite(stop))];
  }

  /** 一角をまとめて頼むと、どの建物を頼み、いくらかかるか。wp は使ってよい作業力、open は画面で明かりが届いている建物。 */
  planOf(block: number, wp = this.countWp(), open: ReadonlySet<number> = this.state.open): BlockPlan {
    const { hubs } = this;
    return planBlock(this.town, { repaired: this.state.repaired, open }, block, this.staff.mates > 0 ? wp : 0, {
      isStarted: (building) => this.isStarted(building),
      priceOf: (building) => askPrice(this.town, building, hubs),
    });
  }

  /** 建物の修理。途中でやめていれば、その続き。 */
  jobOf(site: number): Job {
    return this.jobs.open(site, () => new Job(this.town.idOf(site), this.sizeOf(site), this.kindOf(site)));
  }

  /** 部品1個で、問題を少し軽くする。足りなければ false。 */
  ease(site: number): boolean {
    return this.payParts(this.jobOf(site).ease(this.state.parts));
  }

  /** 残りの部品を払って、すぐ直す。足りなければ false。 */
  finish(site: number): boolean {
    return this.isOpen(site) && !this.town.trialAt(site) && this.payParts(this.jobOf(site).finish(this.state.parts));
  }

  /** 直しきった建物を、街に加える。まだ直しきっていなければ null。 */
  complete(site: number): Repaired | null {
    const job = this.jobs.find(site);
    if (!job?.isDone || !this.isOpen(site) || this.town.trialAt(site)) return null;
    return this.add(site, job.reward, job.reward > 0 ? BALANCE.handWp[this.sizeOf(site)] : 0);
  }

  /**
   * 作業力を払い、仲間に頼んで直してもらう。仲間がいないか、作業力が足りなければ null。
   * 頼んだ時点で、直したことにする。解きかけの盤面はなくなり、部品は見つからない。
   */
  ask(building: number): Repaired | null {
    const price = this.askPriceOf(building);
    if (price === null || !this.isOpen(building) || !this.payWp(price)) return null;
    return this.add(building, 0);
  }

  // ---- 道の灯 ----

  /** 道の灯の街灯の修理。途中でやめていれば、その続き。 */
  lampJob(road: LampRoad): Job {
    if (this.lampRoad?.id !== road.id) {
      if (this.lampRoad) this.lampJobs.drop(this.lampRoad.id);
      this.lampRoad = road;
    }
    return this.lampJobs.open(road.id, () => new Job(road.id, LAMP_SIZE, lampKind(road)));
  }

  isLampStarted(road: LampRoad): boolean {
    return this.lampJobs.savedOf(road.id) !== null;
  }

  /** すぐ直すのに、あと何個要るか */
  lampPrice(road: LampRoad): number {
    return SIZE_RULES[LAMP_SIZE].price - (this.lampJobs.savedOf(road.id)?.paid ?? 0);
  }

  /** このまま手で直しきると増える作業力。どこまでも延ばせる道なので、部品は見つからない。 */
  lampHandWp(road: LampRoad): number {
    return this.lampJobs.savedOf(road.id)?.paid ? 0 : BALANCE.handWp[LAMP_SIZE];
  }

  easeLamp(road: LampRoad): boolean {
    return this.payParts(this.lampJob(road).ease(this.state.parts));
  }

  finishLamp(road: LampRoad): boolean {
    return canLight(this.town, this.state, road) && this.payParts(this.lampJob(road).finish(this.state.parts));
  }

  /** 直しきった道の灯をともす。まだ直しきっていないか、いまは延ばせない所なら null。 */
  completeLamp(road: LampRoad): Repaired | null {
    const job = this.lampJobs.find(road.id);
    if (!job?.isDone || !canLight(this.town, this.state, road)) return null;
    return this.light(road, job.paid === 0 ? BALANCE.handWp[LAMP_SIZE] : 0);
  }

  /** 作業力を払い、道の灯を仲間に頼む。頼めなければ null。 */
  askLamp(road: LampRoad): Repaired | null {
    return canLight(this.town, this.state, road) && this.payWp(LAMP_WP) ? this.light(road, 0) : null;
  }

  private light(road: LampRoad, byHand: number): Repaired {
    const outcome = lightLamps(this.town, this.state, road);
    this.state = outcome.territory;
    this.lampJobs.drop(road.id);
    if (this.lampRoad?.id === road.id) this.lampRoad = null;
    const before = this.countWp();
    this.held = join(this.held, 0, byHand);
    return { ...outcome, wp: this.held.wp - before };
  }

  // ---- 大仕事 ----

  /** 大仕事の段を、いま進められるか。明かりが届いているか、前の版で、ふつうの建物として直してあること。 */
  canTry(site: number): boolean {
    return this.trials.stageOf(site) !== null && (this.state.open.has(site) || this.state.repaired.has(site));
  }

  /** いまの段を終えると増える作業力。部品で楽にしても変わらない。手がかりのない最後の段では、2倍になる。 */
  trialWp(site: number): number {
    const stage = this.trials.stageOf(site);
    return stage ? BALANCE.handWp[stage.size] * (stage.isBlind ? 2 : 1) : 0;
  }

  /** 部品1個で、いまの段を少し軽くする。足りないか、もう決まった回数だけ使っていれば false。 */
  easeTrial(site: number): boolean {
    return this.canTry(site) && this.payParts(this.trials.jobOf(site).ease(this.state.parts));
  }

  /** 解き終えた段を加える。最後の段なら、建物に明かりが戻り、強化の上限が上がることがある。まだ解き終えていなければ null。 */
  completeTrial(site: number): TrialDone | null {
    const plan = this.town.trialAt(site);
    if (!plan || !this.canTry(site)) return null;
    const stageWp = this.trialWp(site);
    const done = this.trials.advance(site);
    if (done === null) return null;
    const total = plan.stages.length;
    this.countWp();
    this.held = join(this.held, 0, stageWp);
    if (done < total) return { done, total, wp: stageWp, parts: 0, steel: 0, repaired: null, top: null };
    this.state = { ...this.state, parts: this.state.parts + plan.parts };
    this.works.receive(plan.steel);
    const { top } = this.works;
    this.works.top = topLevelFor(this.cleared);
    return {
      done, total, wp: stageWp, parts: plan.parts, steel: plan.steel, repaired: this.state.open.has(site) ? this.add(site, 0) : null,
      top: this.works.top > top ? this.works.top : null,
    };
  }

  // ---- 作業所と強化 ----

  /** 作業所を、あと何軒作れるか。作業所の数は、市区町村の全部の街で数える。 */
  get room(): number {
    const { taken, workshops } = this.elsewhere;
    return Math.max(0, workshopLimit(this.state.taken.size + taken) - this.works.workshops.length - workshops);
  }

  /** この建物を、作業所にできる種類か。数の上限は見ない。 */
  canHost(building: number): boolean {
    return this.state.repaired.has(building) && this.isHall(building) && !this.works.isWorkshop(building);
  }

  /** 作業所に向く建物か。駅舎と大仕事の建物は、元の役目のまま使う。 */
  isHall(building: number): boolean {
    return canHost(this.town.buildings[building]!) && building !== this.railway?.station && !this.town.trialAt(building);
  }

  /** 直した建物を、作業所にする。できなければ false。 */
  openWorkshop(building: number): boolean {
    if (this.room === 0 || !this.canHost(building)) return false;
    this.works.open(building, this.clock());
    return true;
  }

  /** 作業所に、ひとりでにたまっている鉄骨（本）。building を省くと、ほかの街も含めた、全部の作業所の分。 */
  readySteel(building?: number): number {
    const now = this.clock();
    this.works.wind(now);
    if (building !== undefined) return this.works.readyOf(building, now);
    return this.works.workshops.reduce((sum, one) => sum + this.works.readyOf(one, now), this.readyElsewhere(now));
  }

  private readyElsewhere(now: number): number {
    return this.others.reduce((sum, { progress: { works } }) => sum + [...(works?.made.keys() ?? [])].reduce((own, building) => own + steelReady(works!.since.get(building), now), 0), 0);
  }

  /** たまっている鉄骨を、ほかの街も含めた、全部の作業所から受け取る。受け取った本数を返す。 */
  collectSteel(): number {
    const now = this.clock();
    this.works.wind(now);
    const away = this.readyElsewhere(now);
    this.works.receive(away);
    this.others = this.others.map(({ town, progress }) => {
      const { works } = progress;
      return works ? { town, progress: { ...progress, works: { ...works, since: new Map([...works.made.keys()].map((building) => [building, sinceAfter(works.since.get(building), now)])) } } } : { town, progress };
    });
    return this.works.workshops.reduce((sum, building) => sum + this.works.collect(building, now), away);
  }

  /** 作業所をたたむ。作業所の数に空きができ、別の建物を選べる。戻った鉄骨と、たまっていた鉄骨の本数を返す。作業所でなければ null。 */
  closeWorkshop(building: number): number | null {
    if (!this.works.isWorkshop(building)) return null;
    // 仲間のようすを数え直す前に、ここまでの作業力を数えておく
    this.countWp();
    const ready = this.works.collect(building, this.clock());
    const steel = ready + this.works.close(building);
    this.staff = this.crewWith();
    return steel;
  }

  /** 部品1個で、組み立てている鉄骨を1か所決める。足りなければ false。 */
  easeMaking(building: number, size?: Size): boolean {
    return this.works.isWorkshop(building) && this.payParts(this.works.makingOf(building, size).ease(this.state.parts));
  }

  /** 作業力を払い、加工を times 回、仲間に頼む。できた鉄骨の本数を返す。頼めなければ 0。解きかけの盤面は、そのまま残る。 */
  askSteel(building: number, times = 1): number {
    if (!this.works.isWorkshop(building) || !this.payWp(this.works.makingWp(building) * times)) return 0;
    return this.works.add(building, times);
  }

  /** 手で取り付け終えた強化を、働きに加える。まだなら null。 */
  completeRaise(building: number): Level | null {
    return this.works.isLoaded(building) && this.works.fittingOf(building).isDone ? this.raise(building) : null;
  }

  /** 鉄骨と作業力を払い、強化の取り付けを仲間に頼む。頼めなければ null。鉄骨を運び入れてあれば、作業力だけを払う。 */
  askRaise(building: number): Level | null {
    const raise = this.state.repaired.has(building) ? this.works.raiseOf(building) : null;
    if (!raise || (!this.works.isLoaded(building) && this.works.steel < raise.steel) || !this.payWp(raise.wp)) return null;
    this.works.load(building);
    return this.raise(building);
  }

  // ---- 起動基地の強化 ----

  /** 次の強化の鉄骨を、起動基地へ運び入れる。もう入れてあれば何もしない。足りなければ false。 */
  loadStretch(): boolean {
    const { next, isLoaded } = this.beacon;
    if (!next || !this.state.isAwake) return false;
    if (!isLoaded) {
      if (!this.works.spend(next.steel)) return false;
      this.beacon.load();
    }
    return true;
  }

  /** 部品1個で、取り付けを少し軽くする。足りなければ false。 */
  easeStretch(): boolean {
    return this.beacon.isLoaded && this.payParts(this.beacon.job().ease(this.state.parts));
  }

  /** 手で取り付け終えた強化で、明かりの届く距離を延ばす。延ばしたあとの距離を返す。まだなら null。 */
  completeStretch(): number | null {
    return this.beacon.isLoaded && this.beacon.job().isDone ? this.stretch() : null;
  }

  /** 鉄骨と作業力を払い、取り付けを仲間に頼む。延ばしたあとの距離を返す。頼めなければ null。鉄骨を運び入れてあれば、作業力だけを払う。 */
  askStretch(): number | null {
    const { next, isLoaded } = this.beacon;
    if (!next || !this.state.isAwake || (!isLoaded && this.works.steel < next.steel) || !this.payWp(next.wp)) return null;
    this.loadStretch();
    return this.stretch();
  }

  private stretch(): number {
    const reach = this.beacon.raise()!;
    this.state = stretch(this.town, this.state, reach);
    return reach;
  }

  // ---- 駅と線路 ----

  /** 直した駅で、時計と行先表示器を直しきったとき。まだなら false。 */
  wakeStation(): boolean {
    return this.railway !== null && this.state.repaired.has(this.railway.station) && this.railway.wake();
  }

  /** 隣の街との区間が開通しているか。線路がつながり、両方の駅の時計が動いていること。 */
  get isConnected(): boolean {
    if (!this.railway || this.others.length === 0) return false;
    return this.railway.isAwake && this.railway.isJoined
      && this.others.every(({ town: { station }, progress: { railway } }) => station !== null && railway?.isAwake === true && railway.done === station.sections.length);
  }

  /** 着工できるか */
  get canBuild(): boolean {
    return this.railway?.canBuild(this.state.repaired) ?? false;
  }

  /** いまの工区へ、鉄骨を運び入れる。もう入れてあれば何もしない。まだ着工できないか、足りなければ false。 */
  loadSection(): boolean {
    const work = this.railway?.work;
    if (!work || !this.canBuild) return false;
    if (!this.railway!.isLoaded) {
      if (!this.works.spend(work.steel)) return false;
      this.railway!.load();
    }
    return true;
  }

  /** 部品1個で、線路を1マス敷く。足りなければ false。 */
  easeSection(): boolean {
    return this.railway?.isLoaded === true && this.payParts(this.railway.sectionJob().ease(this.state.parts));
  }

  /** 手で敷き終えた工区を、線路に加える。敷き終えた工区の数を返す。まだなら null。 */
  completeSection(): number | null {
    return this.railway?.isLoaded && this.railway.sectionJob().isDone ? this.railway.lay() : null;
  }

  /** 鉄骨と作業力を払い、線路を敷くのを仲間に頼む。敷き終えた工区の数を返す。頼めなければ null。鉄骨を運び入れてあれば、作業力だけを払う。 */
  askSection(): number | null {
    const work = this.railway?.work;
    if (!work || !this.canBuild || (!this.railway!.isLoaded && this.works.steel < work.steel) || !this.payWp(work.wp)) return null;
    this.loadSection();
    return this.railway!.lay();
  }

  /** 保存する中身 */
  progress(robot: Point, savedAt: number): Progress {
    this.countWp();
    return { territory: this.state, robot, jobs: this.jobs.save(), savedAt, power: this.held, works: this.works.save(), beacon: this.beacon.save(), railway: this.railway?.save(), trials: this.trials.save(), lamp: this.savedLamp() };
  }

  private savedLamp(): Progress['lamp'] {
    const job = this.lampRoad && this.lampJobs.savedOf(this.lampRoad.id);
    return this.lampRoad && job ? { road: this.lampRoad, job } : undefined;
  }

  private raise(building: number): Level | null {
    // 上限と戻る速さが変わる前に、ここまでの分を数えておく
    this.countWp();
    const level = this.works.raise(building);
    this.staff = this.crewWith();
    return level;
  }

  /** 建物か橋かバス停を、territory の中で直した結果 */
  private mend(site: number, territory: Territory, reward: number): Outcome {
    const stop = this.town.stopOf(site);
    if (stop !== null) return repairStop(this.town, territory, stop, reward);
    return this.town.isBuilding(site) ? repair(this.town, territory, site, reward) : repairCrossing(this.town, territory, site - this.town.buildings.length, reward);
  }

  /** 直した建物か橋かバス停を、街に加える。建物なら、大きさに合わせて仲間が加わる。 */
  private add(site: number, reward: number, byHand = 0): Repaired {
    const outcome = this.mend(site, this.state, reward);
    this.state = outcome.territory;
    this.jobs.drop(site);
    // 上限と戻る速さが変わる前に、ここまでの分を数えておく
    const before = this.countWp();
    const isBuilding = this.town.isBuilding(site);
    if (isBuilding) this.staff = this.crewWith();
    this.held = join(this.held, isBuilding ? JOINS[this.sizeOf(site)] : 0, byHand);
    return { ...outcome, wp: this.held.wp - before };
  }

  private payParts(used: number): boolean {
    this.state = spend(this.state, used);
    return used > 0;
  }

  /** 作業力を払う。仲間がいないか、足りなければ、何も変えずに false を返す。 */
  private payWp(price: number): boolean {
    if (this.staff.mates === 0 || this.countWp() < price) return false;
    this.held = { ...this.held, wp: this.held.wp - price };
    return true;
  }
}
