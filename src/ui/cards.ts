// 地図で選んだ建物や起動基地の、すぐそばに出す札。HTML の文字列で組み立てる。

import type { BasePlan, StationInfo, Writing } from '../content/plan.ts';
import { BALANCE, type ShopGain } from '../core/balance.ts';
import { shopGain, type BlockPlan, tenth } from '../core/crew.ts';
import { crossingSize, type Crossing } from '../core/crossings.ts';
import type { RepairBuilding } from '../core/repair/buildings.ts';
import { LAMP_CHAIN, LAMP_SIZE } from '../core/lamp-roads.ts';
import { sizeOf, type Kind, type Size } from '../core/repair/job.ts';
import type { BlockCount } from '../core/territory.ts';
import type { Gain } from '../core/play.ts';
import { BUS_REACH, STOP_REACH, type Stop } from '../core/stops.ts';
import { BASE_REACH } from '../core/town.ts';
import { TRIAL_HELPS, type TrialPlan } from '../core/trials.ts';
import { HOLD, framesFor, isShop, type Level } from '../core/works.ts';
import { FRAME_NAMES, FRAME_NOTES, KIND_NAMES, SIZE_NAMES, areaOf, nameOf, starsOf } from '../repair/words.ts';
import { iconOf } from './icons.ts';
import { escape, meters } from './panel.ts';

/** 駅の札に出すこと */
export interface StationOffer {
  /** 時計と行先表示器が動いているか。まだなら、手を付けてあるか。 */
  readonly isAwake: boolean;
  readonly isClockStarted: boolean;
  /** 行先表示器の時計に出す時刻 */
  readonly clock: string;
  readonly board: StationInfo['board'];
  /** 駅に残っている記録と、いま開いているか */
  readonly diary: Writing;
  readonly readsDiary: boolean;
  /** 線路を延ばす先の駅 */
  readonly to: string;
  /** 駅のまわりで直した棟数と、着工までに要る棟数。reach は、まわりとして数える距離（m）。 */
  readonly near: { readonly count: number; readonly goal: number; readonly reach: number };
  readonly canBuild: boolean;
  /** 敷き終えた工区と、全部の工区の数 */
  readonly done: number;
  readonly total: number;
  /** いまの工区を進めるのに要ること。全部つながっていれば null。 */
  readonly work: SectionOffer | null;
  /** 保守車両が待っている所 */
  readonly platform: string;
  readonly route: RouteShown;
}

/** 駅と駅を結ぶ、路線図の1区間 */
export interface RouteShown {
  /** 並べる順の、駅の名前 */
  readonly stops: readonly [string, string];
  /** いまいる駅の名前 */
  readonly here: string;
  /** 両方の駅が動き、線路がつながっているか */
  readonly isOpen: boolean;
}

/** 路線図。まだ開通していない区間は点線、開通した区間は実線で描く。 */
export const routeMap = ({ stops, here, isOpen }: RouteShown): string => `
  <div class="route-map${isOpen ? ' is-open' : ''}" role="img" aria-label="${stops[0]}と${stops[1]}の区間は、${isOpen ? '開通しています' : 'まだ開通していません'}">
    ${stops.map((name) => `<b${name === here ? ' class="is-here"' : ''}>${name}</b>`).join('<i></i>')}<span>開通 ${isOpen ? 1 : 0}/1区間</span>
  </div>`;

/** 鉄骨を運び入れて、手で進めるか、仲間に頼む工事。線路の工区と、起動基地の強化。 */
export interface SectionOffer {
  readonly size: Size;
  /** 要る鉄骨と、手持ちの鉄骨（本） */
  readonly steel: number;
  readonly stock: number;
  readonly isLoaded: boolean;
  readonly isStarted: boolean;
  readonly crew: Hands;
  /** 仲間の数。0 の間は、頼む相手がいない。 */
  readonly mates: number;
  readonly hasWorkshop: boolean;
}

/** 起動基地の強化で、明かりの届く距離を延ばす1段 */
export interface StretchOffer extends SectionOffer {
  /** 強化したあとの、明かりの届く距離（m） */
  readonly to: number;
}

/** 明かりの届く距離（m） */
export interface Reach {
  readonly now: number;
  /** 建物づたいに届かせるか、いますぐ直せるようにするのに要る距離。いまの距離で足りるか、延ばしても届かなければ null。 */
  readonly needed: number | null;
  /** needed まで延ばすと、すぐに直せるか */
  readonly isNext: boolean;
  /** 届く距離を延ばす所の名前。起動基地か、保守車両。 */
  readonly base: string;
}

export type Way = 'land' | 'bridge' | 'bus' | 'none';

/** 1棟の直し方を選ぶのに要ること */
export interface Offer {
  readonly kind: Kind;
  /** すぐ直すのに要る部品の数と、手持ち */
  readonly price: number;
  readonly parts: number;
  /** 直すと増えるもの */
  readonly gain: Gain;
  readonly isStarted: boolean;
  /** 仲間に頼むのに要ること。橋は頼めないので、省く。 */
  readonly crew?: CrewOffer | undefined;
}

/** かかる作業力と、手持ちと、手持ちの上限。手持ちは小数も含む。 */
export interface Hands {
  readonly price: number;
  readonly wp: number;
  readonly limit: number;
}

/** 仲間に頼むのに要ること */
export interface CrewOffer extends Hands {
  /** 仲間の数。0 の間は、頼む相手がいない。 */
  readonly mates: number;
  /** いまの手持ちで、同じ一角からまとめて頼める棟数 */
  readonly together: number;
}

/** 作業所で鉄骨を作るのに要ること */
export interface MakeOffer {
  readonly level: Level;
  /** 仲間に1回頼むとできる鉄骨（本） */
  readonly makes: number;
  /** 手で組み立てられる骨組み。小さい順。 */
  readonly frames: readonly { readonly size: Size; readonly makes: number; readonly isStarted: boolean }[];
  /** 作業所をたたむと受け取れる鉄骨（本）。強化に使った分と、ひとりでにたまっている分。 */
  readonly refund: number;
  /** ひとりでにたまっている鉄骨（本） */
  readonly ready: number;
  /** 仲間に1回頼むのに要ること */
  readonly crew: Hands;
  /** いまの手持ちで、まとめて頼める回数 */
  readonly times: number;
}

/** 店か作業所を、1段強化するのに要ること */
export interface RaiseOffer {
  readonly to: Level;
  /** 要る鉄骨と、手持ちの鉄骨（本） */
  readonly steel: number;
  readonly stock: number;
  /** 鉄骨を、もう運び入れてあるか */
  readonly isLoaded: boolean;
  /** 取り付けを仲間に頼むのに要ること */
  readonly crew: Hands;
  /** 鉄骨を作れる所。この建物か、離れた作業所か、まだないか。 */
  readonly maker: 'here' | 'away' | 'none';
}

/** 直した建物を、作業所にする前に見せること */
export interface HostOffer {
  /** 1回にできる鉄骨（本） */
  readonly makes: number;
  /** 加工を仲間に1回頼むのに要ること */
  readonly crew: Hands;
  /** この建物のすぐそばの小さな建物を頼むのにかかる作業力。作業所にする前と、したあと。 */
  readonly near: readonly [number, number];
  /** もう作業所があるか。あれば、たたんで、ここへ移せる。 */
  readonly canMove: boolean;
  /** 作業所にできるまでに、あと何か所の一角を取るか。いまできるなら 0。 */
  readonly blocks: number;
}

/** 建物へ道の灯を延ばすと届くまでの本数。isInReach は、途中の建物を直さなくても、続けて延ばして届くか。 */
export interface LampOffer {
  readonly hops: number;
  readonly isInReach: boolean;
}

/** 大仕事の札に出すこと */
export interface TrialOffer {
  readonly plan: TrialPlan;
  /** 終えた段の数 */
  readonly done: number;
  /** 明かりが届いていて、いまの段を進められるか */
  readonly canTry: boolean;
  /** いまの段を、途中まで解いてあるか */
  readonly isStarted: boolean;
  /** いまの段を終えると増える作業力 */
  readonly wp: number;
  /** 建物に明かりが戻ると増えるもの。もう戻っていれば null。 */
  readonly gain: Gain | null;
  readonly top: TopOffer | null;
}

/** 強化の上限が次に上がるまでの、あと何件かと、上がった先の Lv. */
export interface TopOffer {
  readonly level: Level;
  readonly rest: number;
  /** いまある街で、まだ挑める件数 */
  readonly left: number;
}

/** 数と単位の間で折り返さないようにする。 */
const near = (reach: number) => `${reach}\u00a0m`;
const CLOSE = '<button type="button" class="card-close" data-do="closeCard" aria-label="閉じる">×</button>';
/** まだ直していない建物には、題に難易度の★を並べる。 */
const darkHead = (building: RepairBuilding, more = '') => head(building, more, nameOf(building), starsOf(sizeOf(building.area)));
const head = (building: RepairBuilding, more = '', name = nameOf(building), stars = '') =>
  `${CLOSE}<h2>${escape(name)}${stars}</h2><p class="card-facts">${SIZE_NAMES[sizeOf(building.area)]}　${areaOf(building)}${more}</p>`;
/** 札のボタン。頭に印を付け、label の下に、かかるものや、できるものを小さく添える。押し間違えないように、使えないボタンも消さずに isOff にして、並びを変えない。 */
const way = (action: string, label: string, note: string, { isMain = false, isOff = false, times = 0 } = {}) =>
  `<button type="button"${isMain ? ' class="primary"' : ''} data-do="${action}"${times > 0 ? ` data-times="${times}"` : ''}${isOff ? ' disabled' : ''}>${iconOf(action)}${label}<span>${note}</span></button>`;
/** 仲間が1体もいない間の、頼むボタンに添える文 */
const NO_MATES = '仲間ができたら';
/** 鉄骨を使う工事のボタンに添える文。鉄骨を運び入れたあとも、ボタンの高さが変わらないように、いつも2行にする。 */
const askCost = (steel: number, isLoaded: boolean, price: number) => `${isLoaded ? '鉄骨は搬入済み' : `鉄骨${steel}本`}<br>${price}\u00a0WP`;
const handCost = (steel: number, isLoaded: boolean) => `${isLoaded ? '続きから' : `鉄骨${steel}本`}<br>作業力は不要`;
const LEFT_NOTE = '仲間に頼むと、解きかけのパズルは残りません。';
const notes = (lines: readonly string[]) => `<p class="card-note">${lines.filter(Boolean).join('<br>')}</p>`;
export const workshopName = ({ town }: Pick<RepairBuilding, 'town'>) => `${town}の作業所`;

/** 明かりの届いている、まだ暗い建物。手で直すのは、いつでも選べる。first は、はじめに伝えること。 */
export function openCard(building: RepairBuilding, offer: Offer, first = ''): string {
  return darkHead(building, kindLine(offer)) + ways(offer, first || (isShop(building) ? '強化もできる店です。' : ''));
}

const kindLine = ({ kind, isStarted }: Pick<Offer, 'kind' | 'isStarted'>) => `<br><b>${KIND_NAMES[kind]}</b>${isStarted ? '　途中まで直しています' : ''}`;

/** いちばん先に勧めるのが、仲間に頼むことか。作業力が足りないときと、解きかけのパズルがあるときは、手で直すことを勧める。 */
export const asksFirst = ({ isStarted, crew }: Pick<Offer, 'isStarted' | 'crew'>): boolean => crew !== undefined && crew.mates > 0 && !isStarted && shortOf(crew) === 0;

/** 直し方を選ぶボタンと、足りないものの説明。4つのボタンの場所は、手持ちや仲間の数によらず、いつも同じ。足りないときは、待つことではなく、手で直すことを勧める。 */
function ways(offer: Offer, first = ''): string {
  const { price, parts, gain, isStarted, crew } = offer;
  const lack = price - parts;
  const isAsked = asksFirst(offer);
  const short = crew && crew.mates > 0 ? shortOf(crew) : 0;
  const cannot = !crew ? '頼めません' : crew.mates === 0 ? NO_MATES : '';
  const together = crew?.together ?? 0;
  return `
    <div class="card-ways">
      ${way('ask', '仲間に頼む', cannot || `${crew!.price}\u00a0WP`, { isMain: isAsked, isOff: cannot !== '' || short > 0 })}
      ${way('byHand', '手で直す', isStarted ? '続きから' : '部品なし', { isMain: !isAsked })}
      ${way('atOnce', 'すぐ直す', `部品${price}個`, { isOff: lack > 0 })}
      ${way('plan', 'まとめて頼む', cannot || (together > 1 ? `この一角の${together}棟` : '2棟から'), { isOff: cannot !== '' || together < 2 })}
    </div>
    ${gains(gain)}
    ${notes([
      first,
      crew?.mates === 0 ? '直すと、中で眠っていたロボットが目を覚まし、仲間になります。' : '',
      lack > 0 ? `すぐ直すには、部品があと${lack}個要ります。` : '',
      short > 0 ? `${wpNote(crew!, short)}${gain.handWp > 0 && crew!.price <= crew!.limit ? `この建物を手で直しきると、作業力が${gain.wp + gain.handWp}\u00a0WPふえます。` : ''}` : '',
      isStarted && crew && crew.mates > 0 && short === 0 ? LEFT_NOTE : '',
    ])}`;
}

/** 仲間に頼むのに、あといくら足りないか。切り捨てて見せている手持ちと食い違わないように、切り上げる。 */
const shortOf = ({ price, wp }: Hands) => Math.max(0, Math.ceil(price - wp));

const wpNote = ({ price, limit }: Hands, short: number, what = '仲間に') =>
  price > limit ? `建物を手で直して、作業力を${price}\u00a0WPまでふやすと、仲間にも頼めます。` : `${what}頼むには、あと${short}\u00a0WP要ります。`;

/** 直すと増えるものの一覧。増えないものは書かない。 */
export function gains({ mates, wp, handWp, limit, pace, parts, opened, crossings, stops, blockParts, blockRate, fillsBlock, steel }: Gain): string {
  const reached = [opened > 0 && `建物${opened}棟`, crossings > 0 && `橋${crossings}つ`, stops > 0 && `バス停${stops}か所`].filter(Boolean);
  const rows = ([
    ['作業力', wp > 0 && `<b>＋${wp}\u00a0WP</b>${limit > 0 ? `　上限 ＋${limit}` : ''}`],
    ['作業力の上限', wp === 0 && limit > 0 && `＋${limit}`],
    ['作業力の戻る速さ', pace > 0 && `<b>1時間に＋${pace}</b>`],
    ['仲間', mates > 0 && `<b>＋${mates}体</b>`],
    ['手で直すと', (handWp > 0 || parts > 0) && `${wp > 0 ? 'さらに ' : ''}${[handWp > 0 && `<b>作業力\u00a0＋${handWp}\u00a0WP</b>`, parts > 0 && `<b>部品\u00a0＋${parts}個</b>`].filter(Boolean).join('、')}`],
    [fillsBlock ? '一角の全棟がそろう' : '一角が自分のものに', (blockRate > 1 || blockParts > 0) && [blockRate > 1 && `<b>戻る速さ ${blockRate}倍</b>`, blockParts > 0 && `<b>部品 ＋${blockParts}個</b>`].filter(Boolean).join('、')],
    ['新しく直せる所', reached.length > 0 && reached.join('、')],
    ['作業所にすると', steel > 0 && `1回に鉄骨${steel}本`],
  ] as const).filter(([, what]) => what);
  return rows.length > 0 ? `<table class="card-plan is-gain"><caption>直すと</caption><tbody>${rows.map(([name, what]) => `<tr><th>${name}</th><td>${what}</td></tr>`).join('')}</tbody></table>` : '';
}

/** 一角をまとめて頼む前に、どの建物を頼み、いくらかかるかを見せる。「戻る」は、1棟の札の「まとめて頼む」と同じ場所に置き、続けて押しても直し方が決まらないようにする。wp は、いまの手持ち。 */
export function planCard(town: string, { asked, price, dear, started, dark, trials }: BlockPlan, wp: number): string {
  const left = ([['明かりがまだ届いていない', dark], ['作業力が足りない', dear], ['途中まで手で直してある', started], ['自分で直す大仕事', trials]] as const).filter(([, count]) => count > 0);
  return `
    ${CLOSE}<h2>${escape(town)}の一角をまとめて頼む</h2>
    <p class="card-facts">青く囲んだ${asked.length}棟へ、仲間が走ります。</p>
    <table class="card-plan"><tbody>
      <tr><th>かかる作業力</th><td><b>${price}\u00a0WP</b></td></tr>
      <tr><th>頼んだあとの手持ち</th><td>${Math.floor(wp)} → ${Math.floor(wp - price)}\u00a0WP</td></tr>
    </tbody></table>
    <div class="card-ways is-plan">
      ${way('askAll', `${asked.length}棟を頼む`, `${price}\u00a0WP`, { isMain: true })}
      ${way('unplan', '戻る', '1棟ずつ選ぶ')}
    </div>
    ${left.length > 0 ? `<table class="card-plan is-left"><caption>今回は頼まない建物</caption><tbody>${left.map(([why, count]) => `<tr><th>${why}</th><td>${count}棟</td></tr>`).join('')}</tbody></table>` : ''}`;
}

/** 直すことが決まり、明かりがともるのを待っている建物、橋、バス停。dark は、バス停のまわりの、まだ暗い建物の数。 */
export const soonCard = (site: RepairBuilding | Crossing | Stop, dark = 0): string =>
  `${'use' in site ? head(site) : 'poles' in site ? stopHead(site, dark) : bridgeHead(site)}<p class="card-done">直しています。もうすぐ明かりが戻ります。</p>`;

/**
 * まだ明かりの届いていない建物。gap は、いちばん近い明かりからの距離（m）。明かりが一つもなければ null。
 * how は、明かりの届かせ方。建物づたいなら land、橋を渡るなら bridge、バスで行くなら bus、どれでも届かなければ none。
 */
export function farCard(building: RepairBuilding, gap: number | null, how: Way, { now, needed, isNext, base }: Reach, gain: Gain, lamp: LampOffer | null = null): string {
  const hint = gap === null
    ? '起動基地を直すと、まわりの建物に明かりが届きます。'
    : isNext
      ? `${base}を強化して、明かりの届く距離を${near(needed!)}に延ばすと、すぐに直せます。`
      : how === 'land'
      ? `直した建物から${near(now)}以内になると、直せます。`
      : how === 'bridge'
        ? '川の向こうの建物です。橋の街灯を直して渡り、建物づたいに明かりを広げると、直せます。'
        : how === 'bus'
        ? '建物づたいには届きません。近くのバス停を直して、バスで行くと、直せます。'
        : needed === null
          ? `まわりに${near(now)}以内の建物がないので、建物づたいには届きません。`
          : `まわりに${near(now)}以内の建物がないので、建物づたいには届きません。${base}を強化して、明かりの届く距離を${near(needed)}に延ばすと、届くようになります。`;
  const buttons = [lamp ? lampWay(lamp, how !== 'land' && !isNext) : '', gap !== null && needed !== null ? way('toBase', `${base}へ`, '届く距離を延ばす') : ''].filter(Boolean);
  return `
    ${darkHead(building)}
    ${farPart(gap)}
    ${notes([hint, lamp ? lampNote(lamp) : ''])}
    ${gains(gain)}
    ${buttons.length > 0 ? `<div class="card-ways is-quiet">${buttons.join('')}</div>` : ''}`;
}

const farPart = (gap: number | null) => `<p class="card-far"><b>明かりがまだ届いていません</b>${gap === null ? '' : `いちばん近い明かりまで ${meters(gap)}`}</p>`;
const lampWay = ({ hops }: LampOffer, isMain: boolean) => way('toLamp', '道の灯をのばす', `あと${hops}本で届く`, { isMain });
const lampNote = ({ hops, isInReach }: LampOffer) => (isInReach
  ? `道の灯を${hops}本のばすと、ここまで明かりが届きます。`
  : `道の灯なら、あと${hops}本で届きます。続けてのばせるのは${LAMP_CHAIN}本までなので、途中の建物も直しながら進みます。`);

/** これから延ばす道の灯。goal は、向かっている建物の名前。道を選んだだけなら null。 */
export function lampCard({ length, hops, goal, reach }: { readonly length: number; readonly hops: number; readonly goal: string | null; readonly reach: number }, offer: Offer): string {
  const { opened, crossings, stops } = offer.gain;
  return `
    ${CLOSE}<h2>道の灯${starsOf(LAMP_SIZE)}</h2><p class="card-facts">道ばたの街灯　長さ${meters(length)}${goal ? `<br>${escape(goal)}まで、あと${hops}本` : ''}${kindLine(offer)}</p>
    ${ways(offer, `直すと、この道から${near(reach)}以内の建物を直せるようになります。${opened + crossings + stops === 0 ? 'この1本では、新しく直せる建物はふえません。' : ''}続けてのばせるのは${LAMP_CHAIN}本までで、のばした先の建物を直すと、またのばせます。`)}`;
}

/** 直すことが決まり、灯がともるのを待っている道 */
export const soonLampCard = (): string => `${CLOSE}<h2>道の灯</h2><p class="card-done">直しています。もうすぐ灯がともります。</p>`;

/** 城や神社の大仕事。何段かに分けて、自分の手で直す。lamp は、まだ明かりが届いていないときの、道の灯のこと。 */
export function trialCard(building: RepairBuilding, { plan, done, canTry, isStarted, wp, gain, top }: TrialOffer, gap: number | null = null, lamp: LampOffer | null = null): string {
  const { stages, parts, steel } = plan;
  const isCleared = done >= stages.length;
  const rows = stages.map(({ name, kind, size, isBlind }, i) => {
    const state = i < done ? 'is-done' : i === done && canTry ? 'is-now' : '';
    return `<li class="${state}"><span>${i + 1}</span><span>${i < done ? '' : '<b>'}${escape(name)}${i < done ? '' : '</b>'}${starsOf(size)}</span><small>${i < done ? '直しました' : `${KIND_NAMES[kind]}${isBlind ? '<br>手がかりなし' : ''}`}</small></li>`;
  });
  const [stage] = stages.slice(done);
  return `
    ${head(building, isCleared ? '' : `<br><b>大仕事</b>　全部で${stages.length}段`)}
    ${isCleared ? '<p class="card-done">すべての段を終えて、明かりが戻りました。</p>' : canTry || gap === null ? '' : farPart(gap)}
    <ol class="card-stages">${rows.join('')}</ol>
    ${!stage ? '' : canTry
      ? `<div class="card-ways">${way('byHand', `${done + 1}段目を直す`, isStarted ? '続きから' : '自分の手で', { isMain: true })}</div>`
      : lamp ? `${notes([lampNote(lamp)])}<div class="card-ways">${lampWay(lamp, true)}</div>` : notes(['まわりの建物を直して、明かりを近づけると、挑めます。'])}
    ${stage ? `
      ${rewards([
        [canTry ? 'この段を終えると' : '1段終えるごとに', canTry ? wp > 0 && `作業力 <b>＋${wp}\u00a0WP</b>` : '作業力がふえます'],
        ['全段を終えると', `<b>部品 ＋${parts}個</b>、<b>鉄骨 ＋${steel}本</b>`],
        ['強化の上限', top && top.left > 0 && (top.rest === 1 ? `<b>Lv.${top.level} に上がる</b>` : `あと${top.rest}件で Lv.${top.level}`)],
        ['仲間', gain && gain.mates > 0 && `<b>＋${gain.mates}体</b>${gain.wp > 0 ? `、作業力 <b>＋${gain.wp}\u00a0WP</b>` : ''}`],
      ])}
      ${notes([`仲間には頼めず、部品で「すぐ直す」こともできません。部品で楽にできるのは、1段に${TRIAL_HELPS}回までです。`, '途中でやめても、この段の続きから始められます。'])}` : ''}`;
}

/** 大仕事でもらえるものの一覧。もらえないものは書かない。 */
const rewards = (rows: readonly (readonly [string, string | false | null])[]) =>
  `<table class="card-plan is-gain"><caption>もらえるもの</caption><tbody>${rows.filter(([, what]) => what).map(([name, what]) => `<tr><th>${name}</th><td>${what}</td></tr>`).join('')}</tbody></table>`;

const darkBridgeHead = (crossing: Crossing, more = '') => bridgeHead(crossing, more, starsOf(crossingSize(crossing)));
const bridgeHead = ({ name, length }: Crossing, more = '', stars = '') => `${CLOSE}<h2>${escape(name)}の街灯${stars}</h2><p class="card-facts">橋　長さ${meters(length)}${more}</p>`;

/** 明かりの届いている、まだ暗い橋 */
export function openBridgeCard(crossing: Crossing, offer: Offer): string {
  return darkBridgeHead(crossing, kindLine(offer)) + ways(offer, '街灯がともると、橋の両岸の建物を直せるようになります。橋は、仲間には頼めません。');
}

/** まだ明かりの届いていない橋。gap は、いちばん近い明かりからの距離（m）。 */
export function farBridgeCard(crossing: Crossing, gap: number | null, canReach: boolean): string {
  return `
    ${darkBridgeHead(crossing)}
    <p class="card-far"><b>明かりがまだ届いていません</b>${gap === null ? '' : `いちばん近い明かりまで ${meters(gap)}`}</p>
    <p class="card-note">${gap === null
      ? '起動基地を直すと、まわりの建物に明かりが届きます。'
      : canReach ? `橋から${near(crossing.reach)}以内の建物を直すと、街灯を直せます。` : 'この橋のまわりには、直せる建物がありません。'}</p>`;
}

export function doneBridgeCard(crossing: Crossing): string {
  return `${bridgeHead(crossing)}<p class="card-done">街灯がともり、両岸に明かりが届いています。</p>`;
}

/** バスで行ける所 */
export interface Ride {
  /** Town.stops での番号 */
  readonly stop: number;
  readonly name: string;
  /** まっすぐ測った距離（m） */
  readonly gap: number;
  /** 直すと明かりの届く、まだ暗い建物の数 */
  readonly dark: number;
}

/** バス停は、どこも小さなパズル1つで直る。 */
const darkStopHead = (stop: Pick<Stop, 'name'>, dark: number, more = '') => stopHead(stop, dark, more, starsOf('small'));
const stopHead = ({ name }: Pick<Stop, 'name'>, dark: number, more = '', stars = '') =>
  `${CLOSE}<h2>${escape(name)}のバス停${stars}</h2><p class="card-facts">${dark > 0 ? `まわりに暗い建物 ${dark}棟` : 'まわりの建物は、すべて直しました'}${more}</p>`;
const rideButton = ({ stop }: Pick<Ride, 'stop'>, label: string, note: string, isMain = false) =>
  `<button type="button"${isMain ? ' class="primary"' : ''} data-do="ride" data-stop="${stop}">${iconOf('ride')}${label}<span>${note}</span></button>`;

/** バス停が働き出すまでの、まわりの建物の数。repaired 棟を直してあり、goal 棟で働き出す。 */
export interface StopCount {
  readonly repaired: number;
  readonly goal: number;
  readonly rest: number;
}

/** 直せるバス停。dark は、まわりのまだ暗い建物の数。 */
export function openStopCard(stop: Stop, offer: Offer, dark: number, { goal, rest }: StopCount): string {
  const after = rest > 0 ? `そのうち${goal}棟を直すと、次のバス停へのバスも出ます（あと${rest}棟）。` : 'まわりはもう直してあるので、次のバス停へのバスも、すぐに出ます。';
  return darkStopHead(stop, dark, kindLine(offer)) + ways(offer, `直すと、${near(STOP_REACH)}以内の建物に明かりが届きます。${after}バス停は、仲間には頼めません。`);
}

/** バスで行けば直せるバス停。from は、乗るバス停の名前。 */
export function rideStopCard(ride: Ride, from: string): string {
  return `
    ${darkStopHead(ride, ride.dark)}
    <p class="card-done">「${escape(from)}」からバスで行けます。着いた先のバス停を直すと、まわりの建物も直せるようになります。</p>
    <div class="card-ways">${rideButton(ride, 'バスで行く', '何も使いません', true)}</div>`;
}

/** まだ明かりの届いていないバス停。gap は、いちばん近い明かりからの距離（m）。 */
export function farStopCard(stop: Stop, gap: number | null, dark: number): string {
  return `
    ${darkStopHead(stop, dark)}
    <p class="card-far"><b>明かりがまだ届いていません</b>${gap === null ? '' : `いちばん近い明かりまで ${meters(gap)}`}</p>
    <p class="card-note">${gap === null
      ? '起動基地を直すと、まわりの建物に明かりが届きます。'
      : `${near(STOP_REACH)}以内の建物か、${near(BUS_REACH)}以内のバス停からバスが出るようになると、ここも直せます。`}</p>`;
}

/** 札に並べる行き先の数 */
const RIDES = 6;

/** 直したバス停。here は、ロボットが離れているときの、ここへ来る乗り方。rides は、ここから行ける、まだ暗いバス停。beyond は、バスが出るようになると新しく行けるバス停の数。 */
export function doneStopCard(stop: Stop, dark: number, here: Ride | null, rides: readonly Ride[], count: StopCount, beyond = 0): string {
  const isRunning = count.rest === 0;
  const more = rides.length - RIDES;
  return `
    ${stopHead(stop, dark)}
    ${here ? `<div class="card-ways">${rideButton(here, 'ここへバスで来る', '何も使いません', true)}</div>` : ''}
    ${isRunning ? '' : stopAroundPart(count, beyond)}
    ${rides.length > 0 ? `
      <p class="card-label">まだ暗いバス停へ、バスで行く</p>
      <div class="card-ways is-rides">${rides.slice(0, RIDES).map((ride) => rideButton(ride, escape(ride.name), `${meters(ride.gap)}<br>暗い建物 ${ride.dark}棟`)).join('')}</div>` : ''}
    ${notes([
      more > 0 ? `ほかの${more}か所へは、街の水色の札を押すと行けます。` : '',
      isRunning && rides.length === 0 ? 'ここから行けるバス停は、すべて直しました。' : '',
      '近くの建物は、仲間に頼むときの作業力が少なくて済みます。',
    ])}`;
}

/** 直したバス停から、次のバス停へのバスが出るまでの残り */
const stopAroundPart = ({ repaired, goal, rest }: StopCount, beyond: number) => `
  <div class="card-raise">
    <p><b>次のバス停へのバス</b>まわりを、あと${rest}棟直すと出ます${beyond > 0 ? `（新しく${beyond}か所へ）` : ''}</p>
    <div class="card-goal"><i style="--done:${repaired / goal}"></i><span>${repaired}/${goal}棟</span></div>
    <div class="card-ways">${way('toBeside', '近くの建物へ', '直せる建物を選ぶ', { isMain: true })}</div>
    ${notes([`数えるのは、バス停から${near(STOP_REACH)}以内の建物です。手で直しても、仲間に頼んでもかまいません。`])}
  </div>`;

const orderLine = (order: number) => `<p class="card-done">${order}番目に明かりが戻った建物です。</p>`;

/** もう直した建物。order は、直した順番。host は、作業所にできる建物でだけ渡す。 */
export function doneCard(building: RepairBuilding, order: number, host: HostOffer | null = null): string {
  return `${head(building)}${orderLine(order)}${host ? hostPart(building, host) : ''}`;
}

const autoNote = `1時間に1本ずつでき、${HOLD}本までたまります。`;

/** 手で組み立てる骨組みの、大きさごとの難しさ */
function framesNote(sizes: readonly Size[]): string {
  const counts = sizes.map((size) => FRAME_NOTES[size]).join('、');
  return `${counts}。${sizes.includes('large') ? '大では、仮に渡して確かめる推理も要ります。' : ''}`;
}

function hostPart(building: RepairBuilding, { makes, crew, near: [before, after], blocks, canMove }: HostOffer): string {
  if (blocks > 0) return notes([`一角をあと${blocks}か所取ると、この建物を作業所にできます。`, canMove ? 'いまの作業所をたたんで、ここへ移すこともできます。' : '']);
  const sizes = framesFor(sizeOf(building.area));
  return `
    <div class="card-ways">${way('host', '作業所にする', '何も使いません', { isMain: true })}</div>
    ${notes([
      '作業所は、パズルを解くか、仲間に頼んで、鉄骨を作る所です。あとから別の建物へ移せます。',
      `加工1回で、鉄骨が${makes}本までできます。何もしなくても、${autoNote}`,
      `組み立てるパズルは、${sizes.length > 1 ? `${sizes.map((size) => FRAME_NAMES[size]).join('・')}から毎回選べます` : '小だけです。建物が大きいほど、難しいけれど鉄骨の多いパズルも選べます'}。${framesNote(sizes)}`,
      `道具もここから渡せるので、すぐそばの小さな建物を頼む作業力が、${before}\u00a0WPから${after}\u00a0WPに下がります。`,
      crew.price > crew.limit ? `大きな作業所なので、加工を仲間に頼むには、作業力を${crew.price}\u00a0WPまでふやします。` : '',
    ])}`;
}

/** 作業所。足りないものの説明は、出たり消えたりしてもボタンが動かないように、いちばん下にまとめる。鉄骨は、いつでも手で作れる。いちばん目立たせるのは、解きかけの骨組みか、なければ小さい骨組み。next は、強化したあとの、1回にできる鉄骨（本）。 */
export function workshopCard(building: RepairBuilding, { level, makes, frames, refund, ready, crew, times }: MakeOffer, raise: (RaiseOffer & { readonly next: number }) | null, top: TopOffer | null = null): string {
  const short = shortOf(crew);
  // まだ頼めないときも、2回分を見せて、場所を空けておく
  const batch = Math.max(2, times);
  const first = frames.find(({ isStarted }) => isStarted) ?? frames[0];
  return `
    ${head(building, `<br><b>Lv.${level}</b>　加工1回で、鉄骨が${makes}本できます<br>自動　1時間に1本、いま${ready}/${HOLD}本`, workshopName(building))}
    <p class="card-label">手で組み立てる</p>
    <div class="card-ways is-frames">
      ${frames.map((frame) => way(`make-${frame.size}`, FRAME_NAMES[frame.size], `鉄骨 ＋${frame.makes}<br>${frame.isStarted ? '続きから' : 'はじめから'}`, { isMain: frame === first })).join('')}
    </div>
    ${notes([framesNote(frames.map(({ size }) => size))])}
    <div class="card-ways">
      ${way('askSteel', '仲間に頼む', `${crew.price}\u00a0WP<br>鉄骨 ＋${makes}`, { isOff: short > 0 })}
      ${way('askSteels', 'まとめて頼む', `${batch}回で${crew.price * batch}\u00a0WP<br>鉄骨 ＋${makes * batch}`, { times: batch, isOff: times < 2 })}
    </div>
    ${raise ? raiseWays(raise, `加工1回でできる鉄骨 ${makes}本 → ${raise.next}本`, false) : top ? topPart(top) : ''}
    <div class="card-ways is-quiet">${way('unhost', '作業所をたたむ', refund > 0 ? `鉄骨${refund}本を受け取り、別の建物へ移せます` : '別の建物へ移せます')}</div>
    ${notes([short > 0 ? wpNote(crew, short) : '', ...(raise ? raiseNotes(raise) : [])])}`;
}

/** 直した店。強化すると、作業力の働きがよくなる。rate は、店のある一角の、戻る速さの倍率。 */
export function shopCard(building: RepairBuilding, order: number, level: Level, raise: RaiseOffer | null, top: TopOffer | null = null, rate = 1): string {
  const size = sizeOf(building.area);
  const gainAt = (own: Level): ShopGain => ({ limit: shopGain(size, own).limit, pace: tenth(shopGain(size, own).pace * rate) });
  const now = gainAt(level);
  const next = raise && gainAt(raise.to);
  return `
    ${head(building)}${orderLine(order)}
    <p class="card-level"><b>Lv.${level}</b>　${gainOf(now)}${rate > 1 ? `（一角の${rate}倍を含む）` : ''}</p>
    ${raise && next ? raisePart(raise, gainOf({ limit: next.limit - now.limit, pace: tenth(next.pace - now.pace) }), true) : top ? topPart(top) : ''}`;
}

/** いまの上限まで強化した店と作業所に、上限の上げ方を書く。 */
const topPart = ({ level, rest, left }: TopOffer) => `
  <div class="card-raise">
    <p><b>いまの強化の上限です</b>${left >= rest ? `城や神社の大仕事をあと${rest}件終えると、Lv.${level} へ強化できます` : `Lv.${level} へは、大仕事があと${rest}件要ります`}</p>
    ${left > 0 ? `<div class="card-ways is-quiet">${way('toTrial', '大仕事へ', 'まだ終えていない所を選ぶ')}</div>` : ''}
    ${left < rest ? notes([`いまある街で残っている大仕事は${left}件です。続きは、先の街ができてからになります。`]) : ''}
  </div>`;

const gainOf = ({ limit, pace }: ShopGain) => `作業力の${limit > 0 ? `上限 ＋${limit}、` : ''}戻る速さ ＋${pace}`;

/** 強化の1段。鉄骨が足りないときは、作業所へ行って作ることを勧める。canLead は、いちばん目立つボタンをここに置いてよいか。 */
function raiseWays(offer: RaiseOffer, gain: string, canLead: boolean, more = ''): string {
  const { to, steel, isLoaded, crew, maker } = offer;
  const lack = steelLack(offer);
  const short = shortOf(crew);
  const isAsked = lack === 0 && short === 0 && !isLoaded;
  return `
    <div class="card-raise">
      <p><b>Lv.${to} へ強化</b>${gain}</p>
      <div class="card-ways">
        ${way('askRaise', '取り付けを頼む', askCost(steel, isLoaded, crew.price), { isMain: canLead && isAsked, isOff: lack > 0 || short > 0 })}
        ${way('raise', '手で取り付ける', handCost(steel, isLoaded), { isMain: canLead && lack === 0 && !isAsked, isOff: lack > 0 })}
        ${lack > 0 && maker === 'away' ? way('toWorkshop', '作業所へ', '鉄骨を作る', { isMain: canLead }) : ''}
      </div>
      ${more}
    </div>`;
}

const raisePart = (offer: RaiseOffer, gain: string, canLead: boolean) => raiseWays(offer, gain, canLead, notes(raiseNotes(offer)));

const steelLack = ({ steel, stock, isLoaded }: Pick<RaiseOffer, 'steel' | 'stock' | 'isLoaded'>) => (isLoaded ? 0 : Math.max(0, steel - stock));

/** 強化に足りないものの説明 */
function raiseNotes(offer: RaiseOffer): string[] {
  const { isLoaded, crew, maker } = offer;
  const lack = steelLack(offer);
  const short = shortOf(crew);
  return [
    lack > 0 ? `強化には、鉄骨があと${lack}本要ります。` : short > 0 ? wpNote(crew, short, '取り付けを') : isLoaded ? LEFT_NOTE : '',
    lack > 0 && maker === 'none' ? '鉄骨は、作業所で作れます。一角を1か所取ると、直した建物を作業所にできます。' : '',
  ];
}

/** 明かりの戻った駅。時計を直すと、隣の駅へ線路を延ばせる。 */
export function stationCard(building: RepairBuilding, offer: StationOffer): string {
  const { isAwake, isClockStarted, near: { count, goal, reach }, canBuild, done, total, to, work, diary, readsDiary, platform, route } = offer;
  if (!isAwake) {
    return `
      ${head(building)}
      <p class="card-far"><b>時計と行先表示器が止まっています</b>直すと、行先表示器に、隣の駅の名前がともります。</p>
      <div class="card-ways">${way('byHand', '手で直す', isClockStarted ? '続きから' : '部品なし', { isMain: true })}</div>
      ${notes([total === 0 ? `線路は、もうつながっています。時計が動くと${to}との区間が開通して、いつでもすぐに行き来できます。` : `隣の駅へ線路を延ばすには、駅から${near(reach)}以内の建物も${goal}棟直します。いまは${count}棟です。`])}`;
  }
  return `
    ${head(building)}
    ${boardOf(offer)}
    ${work === null ? routeMap(route) : ''}
    ${readsDiary ? diaryOf(diary) : ''}
    ${work === null ? readyPart(to, platform, route.isOpen) : canBuild ? sectionPart(work, done, total, to) : aroundPart(count, goal, reach, to)}
    <div class="card-ways is-quiet">${way('diary', readsDiary ? '記録を閉じる' : `${diary.title}を読む`, '')}</div>`;
}

function boardOf({ clock, board: { line, stops }, to, done, total, canBuild, work, route }: StationOffer): string {
  const state = work === null ? (route.isOpen ? '開通しています' : '発車できます') : canBuild ? `工事中　${done}/${total}工区` : null;
  return `
    <div class="station-board">
      <b class="board-clock">${clock}</b>
      <table><caption>${line}</caption><tbody>${stops.map(({ name, toward }) => `<tr><th>${name}</th><td>${(name === to ? state : null) ?? toward}</td></tr>`).join('')}</tbody></table>
    </div>`;
}

const diaryOf = ({ title, lines }: Writing) =>
  `<figure class="diary"><figcaption>${title}</figcaption><blockquote>${lines.join('<br>')}</blockquote></figure>`;

const aroundPart = (count: number, goal: number, reach: number, to: string) => `
  <div class="card-raise">
    <p><b>${to}への線路</b>駅のまわりを、あと${goal - count}棟直すと着工できます</p>
    <div class="card-goal"><i style="--done:${count / goal}"></i><span>${count}/${goal}棟</span></div>
    <div class="card-ways">${way('toAround', '近くの建物へ', '直せる建物を選ぶ', { isMain: true })}</div>
    ${notes([`数えるのは、駅から${near(reach)}以内の建物です。手で直しても、仲間に頼んでもかまいません。`])}
  </div>`;

/** 線路の工事の1工区 */
const sectionPart = (offer: SectionOffer, done: number, total: number, to: string): string =>
  buildPart(`<b>${to}への線路　第${done + 1}工区</b>全部で${total}工区　パズルは${FRAME_NAMES[offer.size]}`, offer, ['layTrack', '手で敷く'], 'askTrack');

/** 鉄骨を運び入れて進める工事。鉄骨が足りないときは、作業所へ行って作ることを勧める。 */
function buildPart(title: string, { steel, stock, isLoaded, isStarted, crew, mates, hasWorkshop }: SectionOffer, [action, label]: readonly [string, string], askAction: string): string {
  const lack = steelLack({ steel, stock, isLoaded });
  const short = shortOf(crew);
  const isAsked = mates > 0 && lack === 0 && short === 0 && !isStarted;
  const byHand = way(action, label, handCost(steel, isLoaded), { isMain: lack === 0 && !isAsked, isOff: lack > 0 });
  const byMates = way(askAction, '仲間に頼む', mates === 0 ? NO_MATES : askCost(steel, isLoaded, crew.price), { isMain: isAsked, isOff: mates === 0 || lack > 0 || short > 0 });
  return `
    <div class="card-raise">
      <p>${title}</p>
      <div class="card-ways">
        ${byMates}${byHand}
        ${lack > 0 && hasWorkshop ? way('toWorkshop', '作業所へ', '鉄骨を作る', { isMain: true }) : ''}
      </div>
      ${notes([
        lack > 0 ? `鉄骨があと${lack}本要ります。${hasWorkshop ? '' : '作業所で、パズルを解くと作れます。一角を1か所取ると、直した建物を作業所にできます。'}` : short > 0 && mates > 0 ? wpNote(crew, short) : isStarted ? LEFT_NOTE : '',
        lack === 0 && isLoaded ? '鉄骨は、もう運び入れてあります。' : '',
      ])}
    </div>`;
}

const readyPart = (to: string, platform: string, isOpen: boolean) => isOpen ? `
  <div class="card-raise">
    <p><b>${to}との区間は、開通しています</b>何も使わずに、いつでも行き来できます</p>
    <div class="card-ways">${way('travel', `${to}へ行く`, 'すぐに着きます', { isMain: true })}${way('depart', '景色を見ながら行く', '約45秒')}</div>
  </div>` : `
  <div class="card-raise">
    <p><b>${to}まで、線路がつながりました</b>保守車両が、${platform}で待っています</p>
    <div class="card-ways">${way('depart', '発車する', '何も使いません', { isMain: true })}</div>
  </div>`;

/** 強化が決まり、仲間が取り付けている店か作業所 */
export const risingCard = (building: RepairBuilding, to: Level, isWorkshop: boolean): string =>
  `${head(building, '', isWorkshop ? workshopName(building) : undefined)}<p class="card-done">取り付けています。もうすぐ Lv.${to} になります。</p>`;

/** 起動基地か、代わりの保守車両。動いている間は、明かりの届く距離を延ばせる。stretch は、次の1段。もう上限なら null。back は、保守車両で戻れる街の名前。 */
export function baseCard({ name, place }: Pick<BasePlan, 'name' | 'place'>, isAwake: boolean, reach: number, stretch: StretchOffer | null, back: string | null = null): string {
  return `
    ${CLOSE}<h2>${name}</h2><p class="card-facts">${place}・復興設備</p>
    ${isAwake
      ? `<p class="card-done">${back ? '車両の電源から、' : '動いています。'}まわり${near(BASE_REACH)}の建物に、明かりが届いています。</p>
         ${back ? `<div class="card-ways">${way('depart', `${back}へ戻る`, '何も使いません')}</div>` : ''}
         <p class="card-level"><b>明かりの届く距離　${near(reach)}</b><br>直した建物から${near(reach)}以内の建物を、次に直せます。</p>
         ${stretch ? buildPart(`<b>届く距離を延ばす　${near(reach)} → ${near(stretch.to)}</b>街じゅうの、直した建物に効きます　パズルは${FRAME_NAMES[stretch.size]}`, stretch, ['stretch', '手で取り付ける'], 'askStretch') : notes(['届く距離は、いちばん長くなっています。'])}`
      : `<p class="card-far"><b>止まっています</b>外れた配線をつなぐと、まわり${near(BASE_REACH)}の建物に明かりが届きます。</p>
         <div class="card-ways">${way('byHand', '手で直す', '部品なし', { isMain: true })}</div>`}`;
}

/** 一角の、あと何棟か。取る前は過半数まで、取ったあとは全棟までを数える。 */
export function restOf({ toTake, toFill, isTaken, isFilled }: BlockCount): string {
  if (isFilled) return '全棟に明かりが戻りました';
  return isTaken ? `全棟まで${toFill}棟` : `あと${toTake}棟`;
}

/** 一角の残りの棟数と、そこまで直すと何倍になるか。左上に出す。 */
export function goalOf(count: BlockCount): string {
  const { half, full } = BALANCE.blockRate;
  const rate = count.isFilled ? 1 : count.isTaken ? full : half;
  return `${restOf(count)}${rate > 1 ? `で、戻る速さ${rate}倍` : ''}`;
}
