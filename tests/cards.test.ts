// 選んだ建物の札に、直し方と、直せない理由、次の手掛かりが書かれていること。

import { describe, expect, it } from 'vitest';
import { FACILITIES } from '../src/content/matsue.ts';
import type { RepairBuilding } from '../src/core/repair/buildings.ts';
import type { Crossing } from '../src/core/crossings.ts';
import type { Gain } from '../src/core/play.ts';
import type { Stop } from '../src/core/stops.ts';
import type { TrialPlan } from '../src/core/trials.ts';
import {
  asksFirst, baseCard, gains, doneBridgeCard, doneCard, doneStopCard, farBridgeCard, farCard, farStopCard, goalOf, lampCard, openBridgeCard, openCard, openStopCard, planCard, restOf, rideStopCard, risingCard, shopCard, soonCard, stationCard, trialCard, workshopCard,
  type CrewOffer, type HostOffer, type MakeOffer, type Offer, type RaiseOffer, type Reach, type Ride, type SectionOffer, type StationOffer, type TrialOffer,
} from '../src/ui/cards.ts';

const building: RepairBuilding = { id: 'way/1', use: '店', town: '寺町', area: 81.4, ring: [0, 0, 9, 0, 9, 9, 0, 9] };
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const NONE: Gain = { mates: 0, wp: 0, handWp: 0, limit: 0, pace: 0, parts: 0, opened: 0, crossings: 0, stops: 0, blockParts: 0, blockRate: 1, fillsBlock: false, steel: 0 };
const GAIN: Gain = { ...NONE, mates: 1, wp: 5, parts: 1 };
const offer = (more: Partial<Offer> = {}): Offer => ({ kind: 'boards', price: 3, parts: 0, gain: GAIN, isStarted: false, ...more });
const crew = (more: Partial<CrewOffer> = {}): CrewOffer => ({ mates: 4, price: 22, wp: 40.6, limit: 102, together: 1, ...more });
const has = (html: string, action: string) => html.includes(`data-do="${action}"`);
const isOff = (html: string, action: string) => new RegExp(`data-do="${action}"[^>]* disabled`).test(html);
const reach: Reach = { now: 30, needed: null, isNext: false, base: '起動基地' };
/** どの札からも消してはいけないもの以外の、直すためのボタン */
const WAYS = ['byHand', 'atOnce', 'ask', 'plan', 'askAll'];

describe('直せる建物の札', () => {
  it('建物の種類、広さ、パズルの種類、部品の数を見せる', () => {
    const text = words(openCard(building, offer()));
    expect(text).toContain('寺町の店 ★ ☆☆ 小さな建物 81 ㎡ 屋根の板張り');
    expect(text).toContain('手で直す 部品なし');
    expect(text).toContain('すぐ直す 部品3個');
    expect(text).toContain('直すと 作業力 ＋5 WP 仲間 ＋1体 手で直すと さらに 部品 ＋1個');
  });

  it('部品が足りなくても、選べなくなるのは「すぐ直す」だけ', () => {
    const card = openCard(building, offer({ parts: 1 }));
    expect([isOff(card, 'atOnce'), isOff(card, 'byHand')]).toEqual([true, false]);
    expect(words(card)).toContain('部品があと2個要ります');
    const rich = openCard(building, offer({ parts: 3 }));
    expect(isOff(rich, 'atOnce')).toBe(false);
    expect(words(rich)).not.toContain('要ります');
  });

  it('途中まで直した建物は、続きから直せると分かる', () => {
    const text = words(openCard(building, offer({ isStarted: true, price: 2, gain: { ...GAIN, parts: 0 } })));
    expect(text).toContain('途中まで直しています');
    expect(text).toContain('手で直す 続きから');
    expect(text).not.toContain('部品（手で');
  });
});

/** 札のボタンの、並んでいる順 */
const orderOf = (html: string) => [...html.matchAll(/<button[^>]* data-do="([^"]+)"/g)].map(([, action]) => action).filter((action) => action !== 'closeCard');

describe('ボタンの並び', () => {
  const crews = [undefined, crew(), crew({ mates: 0, together: 0 }), crew({ wp: 0, together: 0 }), crew({ wp: 500, together: 9 }), crew({ price: 900 })];
  const offers = crews.flatMap((own) => [0, 9].flatMap((parts) => [false, true].map((isStarted) => offer({ crew: own, parts, isStarted }))));

  it('建物も橋もバス停も道の灯も、作業力、部品、仲間、解きかけのどれによらず、同じ4つが同じ順に並ぶ', () => {
    const crossing: Crossing = { id: 'bridge/x', name: '橋', length: 14, reach: 30, center: { x: 0, y: 0 }, line: [], sides: [[], []], ring: [] };
    const stop: Stop = { id: 'stop/1', name: '京橋', center: { x: 0, y: 0 }, poles: [], ring: [] };
    for (const own of offers) {
      const cards = [openCard(building, own), openBridgeCard(crossing, own), openStopCard(stop, own, 3, { repaired: 0, goal: 5, rest: 5 }), lampCard({ length: 90, hops: 1, goal: null, reach: 30 }, own)];
      for (const card of cards) expect(orderOf(card)).toEqual(['ask', 'byHand', 'atOnce', 'plan']);
    }
  });

  it('強化と工事でも、頼むのが左、手で直すのが右。作業所へ行くボタンは、その下に足す', () => {
    const hands = [{ price: 40, wp: 0, limit: 104 }, { price: 40, wp: 90, limit: 104 }];
    const base = FACILITIES.find(({ id }) => id === 'base')!;
    for (const own of hands) for (const stock of [0, 20]) for (const isLoaded of [false, true]) {
      const more = stock < 4 && !isLoaded ? ['toWorkshop'] : [];
      const raise: RaiseOffer = { to: 2, steel: 4, stock, isLoaded, crew: own, maker: 'away' };
      expect(orderOf(shopCard(building, 12, 1, raise))).toEqual(['askRaise', 'raise', ...more]);
      for (const mates of [0, 4]) {
        expect(orderOf(baseCard(base, true, 30, { to: 45, size: 'small', steel: 4, stock, isLoaded, isStarted: isLoaded, crew: own, mates, hasWorkshop: true }))).toEqual(['askStretch', 'stretch', ...more]);
      }
    }
  });

  it('作業所では、作業力が変わっても、ボタンの間に説明が出たり消えたりしない', () => {
    const shape = (wp: number, stock: number, isStarted: boolean) => {
      const own = { price: 40, wp, limit: 300 };
      const card = workshopCard(building, { level: 1, makes: 5, refund: 0, ready: 3, frames: [{ size: 'small', makes: 2, isStarted }], crew: own, times: Math.floor(wp / 40) }, { to: 2, steel: 4, stock, isLoaded: false, crew: own, maker: 'here', next: 8 });
      return card.slice(0, card.indexOf('unhost')).replace(/ class="primary"| disabled| data-times="\d+"/g, '').replace(/>[^<]+/g, '>');
    };
    for (const card of [shape(50, 0, false), shape(200, 9, false), shape(200, 9, true)]) expect(card).toBe(shape(0, 0, false));
  });

  it('どのボタンの頭にも、読み上げない印が付く', () => {
    const card = openCard(building, offer({ crew: crew() }));
    expect(card.match(/<svg class="icon"[^>]* aria-hidden="true"/g)).toHaveLength(4);
  });
});

describe('難易度の★', () => {
  const starsIn = (html: string) => /<h2>[^]*?<\/h2>/.exec(html)![0].replace(/[^★☆]/g, '');

  it('大きな建物ほど多い。明かりがまだ届いていなくても見られる', () => {
    for (const [area, stars] of [[149, '★☆☆'], [150, '★★☆'], [600, '★★★']] as const) {
      const own = { ...building, area };
      expect([openCard(own, offer()), farCard(own, 84, 'land', reach, NONE)].map(starsIn)).toEqual([stars, stars]);
    }
  });

  it('橋は長さで決まり、バス停はどこも1つ', () => {
    const bridge = (length: number): Crossing => ({ id: 'bridge/x', name: '橋', length, reach: 30, center: { x: 0, y: 0 }, line: [], sides: [[], []], ring: [] });
    expect([14, 60, 300].map((length) => starsIn(openBridgeCard(bridge(length), offer())))).toEqual(['★☆☆', '★★☆', '★★★']);
    expect(starsIn(farBridgeCard(bridge(300), 80, true))).toBe('★★★');
    const stop: Stop = { id: 'stop/1', name: '市役所前', center: { x: 0, y: 0 }, poles: [], ring: [] };
    expect([openStopCard(stop, offer(), 3, { repaired: 0, goal: 5, rest: 5 }), rideStopCard({ stop: 1, name: '市役所前', gap: 100, dark: 3 }, '京橋'), farStopCard(stop, 90, 3)].map(starsIn)).toEqual(['★☆☆', '★☆☆', '★☆☆']);
  });

  it('直し終えたものには出さない', () => {
    expect([doneCard(building, 3), doneBridgeCard({ id: 'bridge/x', name: '橋', length: 14, reach: 30, center: { x: 0, y: 0 }, line: [], sides: [[], []], ring: [] }), soonCard(building)].map(starsIn)).toEqual(['', '', '']);
  });
});

describe('いちばん先に勧める直し方', () => {
  const main = (html: string) => /class="primary" data-do="(\w+)"/.exec(html)?.[1];

  it('作業力が足りれば仲間に頼むこと。仲間がいないか、足りないか、解きかけなら、手で直すこと', () => {
    const cases = [[offer({ crew: crew() }), 'ask'], [offer({ crew: crew({ mates: 0 }) }), 'byHand'], [offer({ crew: crew({ wp: 21.9 }) }), 'byHand'], [offer({ crew: crew(), isStarted: true }), 'byHand'], [offer(), 'byHand']] as const;
    for (const [own, action] of cases) {
      const html = openCard(building, own);
      expect([main(html), asksFirst(own), html.match(/class="primary"/g)?.length]).toEqual([action, action === 'ask', 1]);
      // 手で直すのは、いつでも選べる
      expect(isOff(html, 'byHand')).toBe(false);
    }
  });

  it('作業力が足りないときは、手で直すとどれだけふえるかを伝える', () => {
    const text = words(openCard(building, offer({ gain: { ...GAIN, wp: 10, handWp: 20 }, crew: crew({ wp: 3 }) })));
    expect(text).toContain('仲間に頼むには、あと19 WP要ります。この建物を手で直しきると、作業力が30 WPふえます。');
  });
});

describe('直すと増えるもの', () => {
  it('増えるものを、全部並べて見せる', () => {
    const text = words(gains({ mates: 6, wp: 30, handWp: 120, limit: 1, pace: 4, parts: 8, opened: 12, crossings: 1, stops: 2, blockParts: 0, blockRate: 1.2, fillsBlock: false, steel: 12 }));
    expect(text).toBe('直すと 作業力 ＋30 WP 上限 ＋1 作業力の戻る速さ 1時間に＋4 仲間 ＋6体 手で直すと さらに 作業力 ＋120 WP 、 部品 ＋8個 一角が自分のものに 戻る速さ 1.2倍 新しく直せる所 建物12棟、橋1つ、バス停2か所 作業所にすると 1回に鉄骨12本');
  });

  it('増えないものは書かない。何も増えなければ、見出しも出さない', () => {
    expect(words(gains({ ...NONE, parts: 3, opened: 4 }))).toBe('直すと 手で直すと 部品 ＋3個 新しく直せる所 建物4棟');
    expect(words(gains({ ...NONE, pace: 0.2 }))).toBe('直すと 作業力の戻る速さ 1時間に＋0.2');
    expect(words(gains({ ...NONE, handWp: 10, limit: 1, parts: 1 }))).toBe('直すと 作業力の上限 ＋1 手で直すと 作業力 ＋10 WP 、 部品 ＋1個');
    expect(words(gains({ ...NONE, blockRate: 1.5, fillsBlock: true }))).toBe('直すと 一角の全棟がそろう 戻る速さ 1.5倍');
    expect(gains(NONE)).toBe('');
  });

  it('明かりの届いていない建物でも、直す前から見られる', () => {
    expect(words(farCard(building, 84, 'land', reach, { ...NONE, mates: 6, wp: 30 }))).toContain('直すと 作業力 ＋30 WP 仲間 ＋6体');
  });
});

describe('仲間に頼む札', () => {
  it('仲間が1体もいない間は頼むボタンを押せず、直すと仲間になることを伝える', () => {
    const card = openCard(building, offer({ crew: crew({ mates: 0, wp: 20, together: 0 }) }));
    expect([isOff(card, 'ask'), isOff(card, 'plan'), isOff(card, 'byHand')]).toEqual([true, true, false]);
    expect(words(card)).toContain('仲間に頼む 仲間ができたら');
    expect(words(card)).toContain('眠っていたロボットが目を覚まし、仲間になります。');
  });

  it('かかる作業力を見せ、足りていれば頼める', () => {
    const card = openCard(building, offer({ crew: crew() }));
    expect(words(card)).toContain('仲間に頼む 22 WP');
    expect([isOff(card, 'ask'), isOff(card, 'byHand')]).toEqual([false, false]);
    expect(words(card)).not.toContain('仲間に頼むには');
    expect(words(card)).not.toContain('仲間になります');
  });

  it('作業力が足りないときも「手で直す」は選べて、待つことではなく、手で直すことを勧める', () => {
    const card = openCard(building, offer({ crew: crew({ wp: 13.2, together: 0 }) }));
    expect([isOff(card, 'ask'), isOff(card, 'atOnce'), isOff(card, 'byHand')]).toEqual([true, true, false]);
    expect(words(card)).toContain('仲間に頼むには、あと9 WP要ります。');
    expect(words(card)).not.toMatch(/待/);
    // 切り捨てて見せている手持ちが、値段に届いて見えるのに頼めない、ということがない
    expect(isOff(openCard(building, offer({ crew: crew({ wp: 21.99 }) })), 'ask')).toBe(true);
    expect(isOff(openCard(building, offer({ crew: crew({ wp: 22 }) })), 'ask')).toBe(false);
  });

  it('上限より高い建物は、手で直して作業力をふやすと頼めることを伝える', () => {
    const text = words(openCard(building, offer({ crew: crew({ price: 136, wp: 102 }) })));
    expect(text).toContain('建物を手で直して、作業力を136 WPまでふやすと、仲間にも頼めます。');
    expect(text).not.toContain('仲間に頼むには');
  });

  it('途中まで手で直した建物を頼むと、解きかけのパズルがなくなることを、先に伝える', () => {
    const started = offer({ isStarted: true, crew: crew() });
    expect(words(openCard(building, started))).toContain('仲間に頼むと、解きかけのパズルは残りません。');
    expect(words(openCard(building, { ...started, isStarted: false }))).not.toContain('解きかけ');
    expect(words(openCard(building, { ...started, crew: crew({ wp: 3 }) }))).not.toContain('解きかけ');
  });

  it('同じ一角に、頼める建物が2棟以上あるときだけ、まとめて頼める', () => {
    expect([0, 1, 2].map((together) => isOff(openCard(building, offer({ crew: crew({ together }) })), 'plan'))).toEqual([true, true, false]);
    expect(words(openCard(building, offer({ crew: crew({ together: 3 }) })))).toContain('まとめて頼む この一角の3棟');
  });

  it('まとめて頼む前に、棟数と合計、頼まない建物の数と理由を見せる', () => {
    const card = planCard('寺町', { asked: [3, 5, 8], price: 67, dear: 2, started: 1, dark: 9, trials: 0 }, 80.7);
    const text = words(card);
    for (const part of ['寺町の一角をまとめて頼む', '3棟', 'かかる作業力 67 WP', '80 → 13 WP', 'まだ届いていない 9棟', '足りない 2棟', '途中まで手で直してある 1棟', '3棟を頼む 67 WP']) expect(text).toContain(part);
    expect([has(card, 'askAll'), has(card, 'unplan')]).toEqual([true, true]);
    expect(words(planCard('寺町', { asked: [3, 5], price: 44, dear: 0, started: 0, dark: 0, trials: 0 }, 80))).not.toContain('頼まない');
  });

  it('窓がともるのを待っている建物には、直すボタンを出さない', () => {
    const card = soonCard(building);
    expect(words(card)).toContain('もうすぐ明かりが戻ります');
    for (const way of WAYS) expect(has(card, way), way).toBe(false);
  });
});

describe('いまは直せない建物の札', () => {
  it('明かりが届いていないことと、いちばん近い明かりまでの距離を見せる', () => {
    const text = words(farCard(building, 84.4, 'land', reach, NONE));
    expect(text).toContain('明かりがまだ届いていません いちばん近い明かりまで 84 m');
    expect(text).toContain('直した建物から30 m以内になると、直せます。');
  });

  it('建物づたいに届かないなら、直し続けても届かないことを先に伝える', () => {
    expect(words(farCard(building, 45, 'none', reach, NONE))).toContain('建物づたいには届きません');
    expect(words(farCard(building, 45, 'land', reach, NONE))).not.toContain('建物づたいには届きません');
  });

  it('届く距離を延ばせば直せる建物では、起動基地の強化を勧める', () => {
    const next = farCard(building, 41, 'land', { now: 30, needed: 45, isNext: true, base: '起動基地' }, NONE);
    expect(words(next)).toContain('明かりの届く距離を45 mに延ばすと、すぐに直せます。');
    expect(has(next, 'toBase')).toBe(true);
    const later = farCard(building, 410, 'none', { now: 45, needed: 60, isNext: false, base: '保守車両' }, NONE);
    expect(words(later)).toContain('まわりに45 m以内の建物がない');
    expect(words(later)).toContain('60 mに延ばすと、届くようになります。');
    expect(has(farCard(building, 84, 'land', reach, NONE), 'toBase')).toBe(false);
    expect(has(farCard(building, null, 'none', { now: 30, needed: 60, isNext: false, base: '起動基地' }, NONE), 'toBase')).toBe(false);
  });

  it('川の向こうの建物は、橋の街灯を直すと届くことを伝える', () => {
    expect(words(farCard(building, 45, 'bridge', reach, NONE))).toContain('橋の街灯を直して');
  });

  it('起動基地が止まっている間は、先に基地を直すことを伝える', () => {
    expect(words(farCard(building, null, 'land', reach, NONE))).toContain('起動基地を直すと');
  });

  it('直した建物には、直し方のボタンを出さず、直した順番を見せる', () => {
    const card = doneCard(building, 12);
    expect(words(card)).toContain('12番目に明かりが戻った建物です。');
    for (const way of WAYS) expect(has(card, way), way).toBe(false);
  });
});

describe('作業所にする札', () => {
  const hall: RepairBuilding = { ...building, use: '建物', area: 293 };
  const host = (more: Partial<HostOffer> = {}): HostOffer => ({ makes: 5, crew: { price: 100, wp: 40, limit: 104 }, near: [34, 20], canMove: false, blocks: 0, ...more });

  it('できる鉄骨、パズルの難しさ、頼む作業力の下がり方、移せることを、決める前に見せる', () => {
    const card = doneCard(hall, 8, host());
    const text = words(card);
    for (const part of ['作業所にする 何も使いません', '加工1回で、鉄骨が5本までできます', '1時間に1本ずつでき、8本までたまります', 'あとから別の建物へ移せます', '小・中から毎回選べます', '小は3×3の格子、中は4×4', '34 WPから20 WPに下がります']) expect(text).toContain(part);
    expect(isOff(card, 'host')).toBe(false);
    expect(text).not.toContain('大きな作業所');
  });

  it('上限が足りず、加工を仲間にまだ頼めない大きさなら、それも決める前に伝える', () => {
    const text = words(doneCard(hall, 8, host({ makes: 12, crew: { price: 240, wp: 100, limit: 104 } })));
    expect(text).toContain('加工を仲間に頼むには、作業力を240 WPまでふやします。');
  });

  it('まだ作れないうちは、あと何か所の一角を取るとよいかだけを見せる', () => {
    const card = doneCard(hall, 8, host({ blocks: 3 }));
    expect(has(card, 'host')).toBe(false);
    expect(words(card)).toContain('一角をあと3か所取ると、この建物を作業所にできます。');
    expect(words(card)).not.toContain('たたんで');
    expect(words(doneCard(hall, 8, host({ blocks: 3, canMove: true })))).toContain('いまの作業所をたたんで、ここへ移すこともできます。');
  });

  it('作業所にできない建物では、作業所のことを書かない', () => {
    expect(words(doneCard(building, 8))).not.toContain('作業所');
  });
});

describe('強化の札', () => {
  const make = (more: Partial<MakeOffer> = {}): MakeOffer => ({ level: 1, makes: 5, refund: 0, ready: 3, frames: [{ size: 'small', makes: 2, isStarted: false }, { size: 'medium', makes: 5, isStarted: false }], crew: { price: 100, wp: 0, limit: 104 }, times: 0, ...more });
  const raise = (more: Partial<RaiseOffer> = {}): RaiseOffer =>
    ({ to: 2, steel: 4, stock: 0, isLoaded: false, crew: { price: 40, wp: 0, limit: 104 }, maker: 'away', ...more });

  it('作業所では、作業力も鉄骨も 0 でも、手で組み立てられる', () => {
    const card = workshopCard(building, make(), { ...raise({ steel: 15, maker: 'here' }), next: 8 });
    expect(words(card)).toContain('寺町の作業所');
    expect(words(card)).toMatch(/手で組み立てる 小 鉄骨 ＋2 はじめから 中 鉄骨 ＋5 はじめから/);
    expect([isOff(card, 'make-small') || isOff(card, 'make-medium'), isOff(card, 'askSteel'), isOff(card, 'raise'), isOff(card, 'askRaise')]).toEqual([false, true, true, true]);
    expect(words(card)).toContain('仲間に頼むには、あと100 WP要ります。');
    expect(words(card)).toContain('Lv.2 へ強化 加工1回でできる鉄骨 5本 → 8本');
    expect(words(card)).toContain('鉄骨があと15本要ります。');
    expect(words(card)).not.toMatch(/待/);
    expect(words(card)).toContain('自動 1時間に1本、いま3/8本');
    // その場で作れるので、ほかの作業所へは誘わない
    expect(has(card, 'toWorkshop')).toBe(false);
  });

  it('解きかけの骨組みがあれば、それをいちばん目立たせる。なければ、いちばん小さい骨組み', () => {
    const lead = (card: string) => /class="primary" data-do="([^"]+)"/.exec(card)?.[1];
    expect(lead(workshopCard(building, make(), null))).toBe('make-small');
    const frames = [{ size: 'small', makes: 2, isStarted: false }, { size: 'medium', makes: 5, isStarted: true }] as const;
    expect(lead(workshopCard(building, make({ frames }), null))).toBe('make-medium');
  });

  it('作業所をたたむと戻る鉄骨を見せる', () => {
    expect(words(workshopCard(building, make({ refund: 15 }), null))).toContain('作業所をたたむ 鉄骨15本を受け取り');
    expect(words(workshopCard(building, make(), null))).toContain('作業所をたたむ 別の建物へ移せます');
  });

  it('いまの作業力で2回分以上あるときだけ、まとめて頼める', () => {
    const card = (times: number) => workshopCard(building, make({ times, crew: { price: 40, wp: 40 * times, limit: 300 } }), null);
    expect([0, 1, 2].map((times) => isOff(card(times), 'askSteels'))).toEqual([true, true, false]);
    expect(card(3)).toContain('data-do="askSteels" data-times="3"');
    expect(words(card(3))).toContain('まとめて頼む 3回で120 WP 鉄骨 ＋15');
  });

  it('大きな作業所では、作業力をふやすと仲間にも頼めることを伝える', () => {
    expect(words(workshopCard(building, make({ makes: 12, crew: { price: 240, wp: 100, limit: 104 } }), null))).toContain('建物を手で直して、作業力を240 WPまでふやすと、仲間にも頼めます。');
  });

  it('店では、いまの働きと、強化で増える分と、要る鉄骨を見せる', () => {
    const card = shopCard(building, 12, 1, raise({ stock: 4, crew: { price: 40, wp: 41, limit: 104 } }));
    const text = words(card);
    for (const part of ['12番目に', 'Lv.1 作業力の戻る速さ ＋3', 'Lv.2 へ強化 作業力の上限 ＋15、戻る速さ ＋3', '手で取り付ける 鉄骨4本 作業力は不要', '取り付けを頼む 鉄骨4本 40 WP']) expect(text).toContain(part);
    expect([isOff(card, 'raise'), isOff(card, 'askRaise')]).toEqual([false, false]);
    expect(words(shopCard(building, 12, 2, raise({ to: 3, steel: 10 })))).toContain('Lv.2 作業力の上限 ＋15、戻る速さ ＋6');
    // 一角の倍率は、いまの分にも、強化でふえる分にも掛かる
    const filled = words(shopCard(building, 12, 2, raise({ to: 3, steel: 10 }), null, 1.5));
    expect(filled).toContain('戻る速さ ＋9（一角の1.5倍を含む）');
    expect(filled).toContain('Lv.3 へ強化 作業力の上限 ＋30、戻る速さ ＋9');
    expect(words(shopCard(building, 12, 2, raise({ to: 3, steel: 10 })))).toContain('Lv.3 へ強化 作業力の上限 ＋30、戻る速さ ＋6');
  });

  it('作業力が足りなくても、鉄骨があれば、手で取り付けられる', () => {
    const card = shopCard(building, 12, 1, raise({ stock: 4, crew: { price: 40, wp: 12.5, limit: 104 } }));
    expect([isOff(card, 'raise'), isOff(card, 'askRaise')]).toEqual([false, true]);
    expect(words(card)).toContain('取り付けを頼むには、あと28 WP要ります。');
  });

  it('鉄骨が足りないときは、作業所へ誘う。作業所がまだなければ、作り方を伝える', () => {
    const away = shopCard(building, 12, 1, raise({ stock: 1 }));
    expect([isOff(away, 'raise'), isOff(away, 'askRaise'), has(away, 'toWorkshop')]).toEqual([true, true, true]);
    expect(words(away)).toContain('鉄骨があと3本要ります。');
    const none = shopCard(building, 12, 1, raise({ maker: 'none' }));
    expect(has(none, 'toWorkshop')).toBe(false);
    expect(words(none)).toContain('一角を1か所取ると、直した建物を作業所にできます。');
  });

  it('運び入れた鉄骨は、もう一度は求めない', () => {
    const card = shopCard(building, 12, 1, raise({ isLoaded: true, crew: { price: 40, wp: 60, limit: 104 } }));
    expect([isOff(card, 'raise'), isOff(card, 'askRaise')]).toEqual([false, false]);
    expect(words(card)).toContain('手で取り付ける 続きから');
    expect(words(card)).not.toContain('鉄骨4本');
    expect(words(card)).toContain('仲間に頼むと、解きかけのパズルは残りません。');
  });

  it('上限まで強化した店と、取り付けている途中の建物には、強化のボタンを出さない', () => {
    for (const card of [shopCard(building, 12, 3, null), risingCard(building, 2, false), risingCard(building, 2, true)]) {
      expect([has(card, 'raise'), has(card, 'askRaise')]).toEqual([false, false]);
    }
    expect(words(risingCard(building, 2, true))).toContain('寺町の作業所');
    expect(words(risingCard(building, 2, false))).toContain('もうすぐ Lv.2 になります。');
  });

  it('まだ直していない店は、直すと何がよくなるかを見せる', () => {
    expect(words(openCard(building, offer({ gain: { ...GAIN, pace: 1 } })))).toMatch(/作業力の戻る速さ 1時間に＋1 .*強化もできる店です。/);
    expect(words(openCard({ ...building, use: '建物' }, offer()))).not.toMatch(/店です|戻る速さ/);
  });
});

describe('橋の札', () => {
  const crossing: Crossing = { id: 'bridge/京橋', name: '京橋', length: 14, reach: 30, center: { x: 0, y: 0 }, line: [], sides: [[], []], ring: [] };

  it('直すと何が起きるかを伝え、手で直すか、部品ですぐ直すかを選べる', () => {
    const card = openBridgeCard(crossing, offer({ kind: 'wiring' }));
    expect(words(card)).toContain('京橋の街灯');
    expect(words(card)).toContain('両岸の建物を直せるようになります');
    expect([isOff(card, 'atOnce'), isOff(card, 'byHand')]).toEqual([true, false]);
  });

  it('仲間には頼めないと伝える', () => {
    const card = openBridgeCard(crossing, offer({ kind: 'wiring' }));
    expect([isOff(card, 'ask'), isOff(card, 'plan')]).toEqual([true, true]);
    expect(words(card)).toContain('橋は、仲間には頼めません。');
  });

  it('まだ届かない橋と、直した橋には、直すボタンを出さない', () => {
    expect(words(farBridgeCard(crossing, 80, true))).toContain('橋から30 m以内の建物を直すと');
    for (const card of [farBridgeCard(crossing, 80, true), doneBridgeCard(crossing), soonCard(crossing)]) {
      for (const way of WAYS) expect(has(card, way), way).toBe(false);
    }
  });
});

it('起動基地の札は、復興設備と分かり、動いたあとは直すボタンが消える', () => {
  const base = FACILITIES.find(({ id }) => id === 'base')!;
  expect(words(baseCard(base, false, 30, null))).toContain('復興設備');
  expect(baseCard(base, false, 30, null)).toContain('data-do="byHand"');
  expect(baseCard(base, true, 30, null)).not.toContain('data-do="byHand"');
});

it('動いている起動基地では、明かりの届く距離を延ばせる。上限なら、そのことを伝える', () => {
  const base = FACILITIES.find(({ id }) => id === 'base')!;
  const next = { to: 45, size: 'small', steel: 10, stock: 10, isLoaded: false, isStarted: false, crew: { price: 40, wp: 9, limit: 102 }, mates: 4, hasWorkshop: true } as const;
  const card = baseCard(base, true, 30, next);
  for (const part of ['明かりの届く距離 30 m', '30 m → 45 m', '手で取り付ける 鉄骨10本', '仲間に頼む 鉄骨10本 40 WP']) expect(words(card)).toContain(part);
  expect([isOff(card, 'stretch'), isOff(card, 'askStretch')]).toEqual([false, true]);
  const lack = baseCard(base, true, 30, { ...next, stock: 3 });
  expect([isOff(lack, 'stretch'), has(lack, 'toWorkshop')]).toEqual([true, true]);
  expect(has(baseCard(base, true, 75, null), 'stretch')).toBe(false);
  expect(has(baseCard(base, false, 30, next), 'stretch')).toBe(false);
});

it('地図データの文字は、そのまま画面の命令にならないように書き換える', () => {
  expect(openCard({ ...building, town: '<b>町' }, offer())).toContain('&#60;b&#62;町');
});

it('一角の残りは、取る前は過半数まで、取ったあとは全棟までを数える', () => {
  const count = { repaired: 9, total: 21, toTake: 2, toFill: 12, isTaken: false, isFilled: false };
  expect(restOf(count)).toBe('あと2棟');
  expect(restOf({ ...count, repaired: 11, toTake: 0, toFill: 10, isTaken: true })).toBe('全棟まで10棟');
  expect(restOf({ ...count, repaired: 21, toTake: 0, toFill: 0, isTaken: true, isFilled: true })).toBe('全棟に明かりが戻りました');
  expect(goalOf(count)).toBe('あと2棟で、戻る速さ1.2倍');
  expect(goalOf({ ...count, repaired: 11, toTake: 0, toFill: 10, isTaken: true })).toBe('全棟まで10棟で、戻る速さ1.5倍');
  expect(goalOf({ ...count, repaired: 21, toTake: 0, toFill: 0, isTaken: true, isFilled: true })).toBe('全棟に明かりが戻りました');
});

describe('駅の札', () => {
  const info = FACILITIES.find(({ id }) => id === 'station')!;
  const work = (more: Partial<SectionOffer> = {}): SectionOffer => ({ size: 'medium', steel: 10, stock: 12, isLoaded: false, isStarted: false, crew: { price: 100, wp: 120, limit: 200 }, mates: 60, hasWorkshop: true, ...more });
  const card = (more: Partial<StationOffer> = {}) => stationCard({ ...building, name: '松江駅' }, {
    isAwake: true, isClockStarted: false, clock: '07:04', board: info.board!, diary: info.diary!, readsDiary: false, to: '乃木', near: { count: 50, goal: 50, reach: 300 }, canBuild: true, done: 1, total: 4, work: work(),
    platform: '駅の西の出口', route: { stops: ['松江', '乃木'], here: '松江', isOpen: false }, ...more,
  });

  it('時計が止まっている間は、直すことだけを勧め、着工の条件も先に伝える', () => {
    const html = card({ isAwake: false, canBuild: false, near: { count: 12, goal: 50, reach: 300 } });
    expect(words(html)).toContain('松江駅');
    expect(words(html)).toContain('時計と行先表示器が止まっています');
    expect(words(html)).toContain('50棟直します。いまは12棟です。');
    expect([has(html, 'byHand'), has(html, 'layTrack'), has(html, 'depart')]).toEqual([true, false, false]);
    expect(words(card({ isAwake: false, isClockStarted: true }))).toContain('手で直す 続きから');
  });

  it('時計が動くと、時刻と隣の駅を見せ、記録は開いたときだけ出す', () => {
    const text = words(card({ canBuild: false, near: { count: 49, goal: 50, reach: 300 } }));
    for (const part of ['07:04', '乃木', '東松江', 'あと1棟直すと着工できます', '49/50棟', '最終放送の記録を読む']) expect(text).toContain(part);
    const line = words(info.diary!.lines[0]!);
    expect(text).not.toContain(line);
    expect(words(card({ readsDiary: true }))).toContain(line);
    expect(has(card({ canBuild: false }), 'layTrack')).toBe(false);
  });

  it('着工すると、工区の進みと、手で敷く、仲間に頼むを選べる', () => {
    const html = card();
    for (const part of ['第2工区', '工事中 1/4工区', '手で敷く 鉄骨10本', '仲間に頼む 鉄骨10本 100 WP']) expect(words(html)).toContain(part);
    expect([isOff(html, 'layTrack'), isOff(html, 'askTrack'), has(html, 'toWorkshop')]).toEqual([false, false, false]);
    // 運び入れたあとは、手持ちの鉄骨がなくても続けられる
    const loaded = card({ work: work({ isLoaded: true, stock: 0 }) });
    expect(words(loaded)).toContain('手で敷く 続きから');
    expect(isOff(loaded, 'layTrack')).toBe(false);
  });

  it('作業力が足りなくても手で敷ける。鉄骨が足りなければ、作業所を勧める', () => {
    const poor = card({ work: work({ crew: { price: 100, wp: 3.2, limit: 200 } }) });
    expect([isOff(poor, 'layTrack'), isOff(poor, 'askTrack')]).toEqual([false, true]);
    const lack = card({ work: work({ stock: 3 }) });
    expect([isOff(lack, 'layTrack'), isOff(lack, 'askTrack'), has(lack, 'toWorkshop')]).toEqual([true, true, true]);
    expect(words(lack)).toContain('鉄骨があと7本要ります。');
    const none = card({ work: work({ stock: 0, hasWorkshop: false }) });
    expect(has(none, 'toWorkshop')).toBe(false);
    expect(words(none)).toContain('直した建物を作業所にできます');
  });

  it('全部つながると、何も使わずに発車できる', () => {
    const html = card({ done: 4, work: null });
    expect(words(html)).toContain('発車する 何も使いません');
    expect([isOff(html, 'depart'), has(html, 'layTrack')]).toEqual([false, false]);
  });
});

describe('バス停の札', () => {
  const stop: Stop = { id: 'stop/1', name: '京橋', center: { x: 0, y: 0 }, poles: [], ring: [] };
  const count = { repaired: 3, goal: 10, rest: 7 };
  const ready = { repaired: 12, goal: 10, rest: 0 };
  const ride = (more: Partial<Ride> = {}): Ride => ({ stop: 7, name: '寺町', gap: 312.4, dark: 41, ...more });

  it('明かりが届いていれば手で直せて、仲間に頼むボタンは押せない', () => {
    const html = openStopCard(stop, offer({ kind: 'leaks' }), 30, count);
    expect(words(html)).toContain('そのうち10棟を直すと、次のバス停へのバスも出ます（あと7棟）');
    expect(words(openStopCard(stop, offer(), 30, ready))).toContain('次のバス停へのバスも、すぐに出ます');
    expect(words(html)).toContain('京橋のバス停 ★ ☆☆ まわりに暗い建物 30棟 漏電探し');
    expect([isOff(html, 'byHand'), isOff(html, 'ask'), isOff(html, 'plan'), has(html, 'ride')]).toEqual([false, true, true, false]);
  });

  it('離れたバス停へは、乗るバス停の名前と、何も使わないことを伝える', () => {
    const html = rideStopCard(ride(), '京橋');
    expect(words(html)).toContain('「京橋」からバスで行けます');
    expect(words(html)).toContain('バスで行く 何も使いません');
    expect(html).toContain('data-stop="7"');
    expect(has(html, 'byHand')).toBe(false);
  });

  it('明かりが届いていないバス停では、届かせ方を伝える', () => {
    const text = words(farStopCard(stop, 512, 12));
    expect(text).toContain('いちばん近い明かりまで 512 m');
    expect(text).toContain('60 m以内の建物か、400 m以内のバス停からバスが出るようになると');
    expect(words(farStopCard(stop, null, 12))).toContain('起動基地を直すと');
  });

  it('直したバス停には、行き先を6か所まで、距離と暗い建物の数を付けて並べる', () => {
    const html = doneStopCard(stop, 0, null, Array.from({ length: 8 }, (_, i) => ride({ stop: i, name: `行き先${i}` })), ready);
    expect(html.match(/data-do="ride"/g)).toHaveLength(6);
    expect(words(html)).toContain('行き先0 312 m 暗い建物 41棟');
    expect(words(html)).toContain('ほかの2か所へは');
    const last = doneStopCard(stop, 3, ride({ stop: 1 }), [], ready);
    expect(words(last)).toContain('ここへバスで来る');
    expect(words(last)).toContain('ここから行けるバス停は、すべて直しました');
  });

  it('働き出す前のバス停では、あと何棟かと、行けるようになるバス停の数を見せ、まわりの建物へ誘う', () => {
    const html = doneStopCard(stop, 20, null, [], count, 4);
    expect(words(html)).toContain('次のバス停へのバス まわりを、あと7棟直すと出ます（新しく4か所へ） 3/10棟');
    expect(words(html)).toContain('バス停から60 m以内の建物です');
    expect([has(html, 'toBeside'), has(html, 'ride'), words(html).includes('すべて直しました')]).toEqual([true, false, false]);
    expect(has(doneStopCard(stop, 20, null, [ride()], ready), 'toBeside')).toBe(false);
  });

  it('建物づたいに届かない建物でも、バスで行けるなら、そう伝える', () => {
    expect(words(farCard(building, 45, 'bus', reach, NONE))).toContain('近くのバス停を直して、バスで行くと、直せます');
  });
});

describe('道の灯と大仕事の札', () => {
  const plan: TrialPlan = {
    building: 'way/1', name: '城', parts: 30, steel: 60,
    stages: [{ name: '一階の配線', kind: 'wiring', size: 'large' }, { name: '二階の漏電', kind: 'leaks', size: 'large', isBlind: true }],
  };
  const trial = (more: Partial<TrialOffer> = {}): TrialOffer => ({ plan, done: 0, canTry: true, isStarted: false, wp: 120, gain: GAIN, top: { level: 4, rest: 1, left: 3 }, ...more });

  it('大仕事では、手で直す道だけを出し、もらえるものと段の様子を先に見せる', () => {
    const html = trialCard(building, trial());
    expect(has(html, 'byHand')).toBe(true);
    for (const action of ['ask', 'atOnce', 'plan']) expect(has(html, action)).toBe(false);
    for (const text of ['一階の配線', '二階の漏電', '手がかりなし', '＋120', '＋30個', '＋60本', 'Lv.4']) expect(words(html)).toContain(text);
    expect(words(trialCard(building, trial({ done: 1, isStarted: true })))).toMatch(/直しました.*2段目を直す 続きから/);
  });

  it('明かりが届いていなければ、挑むボタンの代わりに、道の灯を勧める', () => {
    const html = trialCard(building, trial({ canTry: false }), 130, { hops: 2, isInReach: true });
    expect(has(html, 'byHand')).toBe(false);
    expect(has(html, 'toLamp')).toBe(true);
    expect(words(html)).toContain('130 m');
    expect(has(trialCard(building, trial({ canTry: false }), 130, null), 'toLamp')).toBe(false);
  });

  it('全部の段を終えたら、直すボタンも、もらえるものも出さない', () => {
    const html = trialCard(building, trial({ done: 2, canTry: false }));
    expect(html).not.toContain('data-do="byHand"');
    expect(words(html)).toContain('明かりが戻りました');
    expect(words(html)).not.toContain('もらえるもの');
  });

  it('道の灯の札は、向かう建物と、続けられる本数、まだ何にも届かないことを伝える', () => {
    const text = words(lampCard({ length: 150, hops: 2, goal: '松江城', reach: 30 }, offer({ gain: { ...NONE, handWp: 20 } })));
    for (const part of ['150 m', '松江城まで、あと2本', '2本まで', 'この1本では、新しく直せる建物はふえません']) expect(text).toContain(part);
    expect(words(lampCard({ length: 90, hops: 1, goal: null, reach: 30 }, offer({ gain: { ...NONE, opened: 3 } })))).not.toContain('この1本では');
  });

  it('届かない建物の札にも、道の灯を延ばすボタンが出る', () => {
    expect(has(farCard(building, 90, 'land', reach, GAIN), 'toLamp')).toBe(false);
    expect(has(farCard(building, 90, 'land', reach, GAIN, { hops: 1, isInReach: true }), 'toLamp')).toBe(true);
  });

  it('強化の上限では、上げ方を伝え、いまある街で足りなければ、そう書く', () => {
    const html = shopCard(building, 3, 3, null, { level: 4, rest: 1, left: 3 });
    expect(has(html, 'toTrial')).toBe(true);
    expect(words(html)).toContain('Lv.4');
    expect(words(html)).not.toContain('先の街');
    expect(words(shopCard(building, 3, 4, null, { level: 5, rest: 4, left: 2 }))).toContain('先の街');
    expect(has(shopCard(building, 3, 5, null, null), 'toTrial')).toBe(false);
  });
});
