// 部品、電力、生産、地区の数え方が、企画書（docs/history/GAME_DESIGN_v0.4.md 第1節、第4節、第7節）の決まりどおりかを確かめる。

import { describe, expect, it } from 'vitest';
import { FACILITIES, SUPPLIES } from '../src/content/matsue.ts';
import {
  FIRST_PARTS, begin, canConnect, connect, countRunning, discover, isLocated, isRestored, obstacleTo, powerOf, read, receive, repair, take,
  untilArrival, untilNextArrival, type Progress,
} from '../src/core/progress.ts';
import type { Route } from '../src/core/walk-graph.ts';

/** 数の決まりを確かめるだけなので、道の形は問わない。 */
const cable = {} as Route;
const second = 1000;
const at = 1_800_000_000_000;

const run = (progress: Progress, id: string, now = at): Progress => repair(connect(progress, id, cable), id, now);
const start = begin(FACILITIES, SUPPLIES);
const withBase = run(start, 'base');
const withDepot = run(withBase, 'depot');
const withPark = run(withDepot, 'park');

describe('城下地区を直す', () => {
  it('起動基地は、部品も送電もなしで動かせる', () => {
    expect(start.parts).toBe(5);
    expect(start.status.get('base')!.state).toBe('powered');
    expect(obstacleTo(start, 'base')).toBeNull();
    expect(withBase.parts).toBe(5);
    expect(powerOf(withBase)).toEqual({ used: 0, supply: 3 });
    expect(countRunning(withBase, 'castle')).toEqual({ running: 1, total: 3 });
  });

  it('接続元が動いていない施設へは送電できない', () => {
    expect(obstacleTo(start, 'depot')).toEqual({ kind: 'source', source: 'base' });
    expect(connect(start, 'depot', cable)).toBe(start);
    expect(obstacleTo(withBase, 'park')).toEqual({ kind: 'source', source: 'depot' });
  });

  it('未接続、通電済み・要修理、稼働中の順に変わり、部品と電力は1度だけ使う', () => {
    expect(withBase.status.get('depot')!.state).toBe('dark');
    expect(repair(withBase, 'depot', at)).toBe(withBase);

    const powered = connect(withBase, 'depot', cable);
    expect(powered.status.get('depot')).toMatchObject({ state: 'powered', cable });
    expect(powered.parts).toBe(5);

    const running = repair(powered, 'depot', at);
    expect(running.status.get('depot')!.state).toBe('running');
    expect(running.parts).toBe(3);
    expect(powerOf(running)).toEqual({ used: 1, supply: 3 });
    expect(repair(running, 'depot', at)).toBe(running);
    expect(connect(running, 'depot', cable)).toBe(running);
  });

  it('回収所が動くと、城山公園と対岸の配電所が同時に送電できるようになる', () => {
    for (const id of ['park', 'substation']) {
      expect(canConnect(withBase, id)).toBe(false);
      expect(canConnect(withDepot, id)).toBe(true);
      expect(obstacleTo(withDepot, id)).toBeNull();
    }
    expect(FACILITIES.filter(({ id }) => canConnect(withDepot, id)).map(({ id }) => id)).toEqual(['park', 'substation']);
  });

  it('3施設が動くと、城下地区だけが復興する', () => {
    expect(countRunning(withDepot, 'castle')).toEqual({ running: 2, total: 3 });
    expect(isRestored(withDepot, 'castle')).toBe(false);
    expect(isRestored(withPark, 'castle')).toBe(true);
    expect(isRestored(withPark, 'station')).toBe(false);
    expect(countRunning(withPark, 'station')).toEqual({ running: 0, total: 3 });
    expect(withPark.parts).toBe(1);
    expect(powerOf(withPark)).toEqual({ used: 2, supply: 3 });
  });
});

describe('修理を止めるもの', () => {
  it('部品が足りなければ、送電はできても修理はできず、足りない数を返す', () => {
    const poor = connect({ ...withDepot, parts: 1 }, 'park', cable);
    expect(poor.status.get('park')!.state).toBe('powered');
    expect(obstacleTo(poor, 'park')).toEqual({ kind: 'parts', short: 1 });
    expect(repair(poor, 'park', at)).toBe(poor);
  });

  it('空き電力が足りなければ、足りない量を返す', () => {
    // 配電所の予備電源なしで、駅まで動かそうとした場合
    const rules = FACILITIES.map((f) => (f.id === 'substation' ? { ...f, power: 0 } : f));
    const crowded = ['base', 'depot', 'park', 'substation'].reduce((p, id) => run(p, id), { ...begin(rules, SUPPLIES), parts: 99 });
    expect(powerOf(crowded)).toEqual({ used: 2, supply: 3 });
    expect(obstacleTo(connect(crowded, 'station', cable), 'station')).toEqual({ kind: 'power', short: 1 });
  });

  it('全施設の修理に使う部品は、初めの5個と、4か所の資材で拾える8個でちょうど足りる', () => {
    const collected = SUPPLIES.reduce((p, { id }) => take(p, id), start);
    expect(collected.parts).toBe(FIRST_PARTS + 4 * 2);
    expect(collected.parts).toBe(FACILITIES.reduce((sum, { parts }) => sum + parts, 0));
    const all = FACILITIES.reduce((p, { id }) => run(p, id), collected);
    expect(all.parts).toBe(0);
    expect(powerOf(all)).toEqual({ used: 5, supply: 6 });
  });
});

describe('街に残る資材', () => {
  it('1か所につき、1度だけ受け取れる', () => {
    const once = take(start, 'ohashi');
    expect(once.parts).toBe(start.parts + 2);
    expect(take(once, 'ohashi')).toBe(once);
    expect(take(once, 'terrsa').parts).toBe(start.parts + 4);
    // 街の記録は、拾っても部品にならない
    expect(take(once, 'lantern')).toBe(once);
  });

  it('場所は、そばを通ると分かる', () => {
    expect(isLocated(withDepot, 'ohashi')).toBe(false);
    const seen = discover(withDepot, 'ohashi');
    expect(isLocated(seen, 'ohashi')).toBe(true);
    expect(isLocated(seen, 'terrsa')).toBe(false);
    expect(discover(seen, 'ohashi')).toBe(seen);
  });

  it('城山公園が動くと、残りの場所がすべて分かる', () => {
    for (const { id } of SUPPLIES) {
      expect(isLocated(connect(withDepot, 'park', cable), id)).toBe(false);
      expect(isLocated(withPark, id)).toBe(true);
    }
  });
});

describe('地図帳に残すこと', () => {
  it('電気を送った順を残す。直した順とは限らない', () => {
    const both = connect(connect(withDepot, 'substation', cable), 'park', cable);
    expect(both.wired).toEqual(['depot', 'substation', 'park']);
    expect(repair(both, 'park', at).wired).toEqual(both.wired);
  });

  it('地区の最後の1か所を直した日時と、その施設を残す', () => {
    const later = at + 90 * second;
    expect(withDepot.restored.size).toBe(0);
    expect(run(withDepot, 'park', later).restored).toEqual(new Map([['castle', { at: later, last: 'park' }]]));
    // 送電の順を変えて最後に回した施設が、最後に直した施設になる
    const rich = { ...withDepot, parts: 99 };
    const stationFirst = run(run(run(rich, 'substation'), 'station'), 'workshop', later);
    expect(stationFirst.restored).toEqual(new Map([['station', { at: later, last: 'workshop' }]]));
  });

  it('街の記録は、読んだ順に1度ずつ残る', () => {
    const one = read(start, 'lantern');
    expect(read(one, 'lantern')).toBe(one);
    expect(read(one, 'chidori').found).toEqual(['lantern', 'chidori']);
    expect(one.parts).toBe(start.parts);
  });
});

describe('部品の入荷', () => {
  const after = (seconds: number, progress = withDepot) => receive(progress, at + seconds * second);

  it.each([[119, 0], [120, 1], [239, 1], [240, 2]])('回収所が動いて%i秒で、累計%i個', (seconds, made) => {
    expect(after(seconds).status.get('depot')!.made).toBe(made);
    expect(after(seconds).parts).toBe(3 + made);
  });

  it('こまめに数えても、まとめて数えても、同じ数になる', () => {
    let often = withDepot;
    for (let s = 0; s <= 1000; s += 0.7) often = receive(often, at + s * second);
    expect(often.parts).toBe(after(1000).parts);
    expect(receive(often, at + 1000 * second)).toBe(often);
  });

  it('1周期に満たない時間は、次に数える分へ残る', () => {
    expect(untilArrival(after(130), 'depot', at + 130 * second)).toBe(110);
    expect(untilArrival(withDepot, 'depot', at)).toBe(120);
    expect(untilArrival(withDepot, 'park', at)).toBeNull();
  });

  it('いちばん早い入荷までの時間が分かる', () => {
    expect(untilNextArrival(withBase, at)).toBeNull();
    expect(untilNextArrival(withDepot, at + 30 * second)).toBe(90);
    const rich = { ...withDepot, parts: 99 };
    const withWorkshop = run(run(rich, 'substation'), 'workshop', at + 100 * second);
    expect(untilNextArrival(withWorkshop, at + 105 * second)).toBe(15);
    expect(untilNextArrival(receive(withWorkshop, at + 125 * second), at + 125 * second)).toBe(35);
  });

  it('時計が戻っても、数は減らず、数え終えた時刻も戻らない', () => {
    const later = after(130);
    expect(receive(later, at - 3600 * second)).toBe(later);
    expect(untilArrival(later, 'depot', at - 3600 * second)).toBe(120);
  });

  it('離れていた時間は、8時間分まで数える', () => {
    expect(after(8 * 3600).status.get('depot')!.made).toBe(240);
    expect(after(30 * 3600).status.get('depot')!.made).toBe(240);
  });

  it('回収所と工房が動き始めてから10分で、合わせて25個届く', () => {
    const both = ['base', 'depot', 'substation', 'workshop'].reduce((p, id) => run(p, id), { ...start, parts: 99 });
    expect(after(600, both).parts - both.parts).toBe(25);
  });
});
