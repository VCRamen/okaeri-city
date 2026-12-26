// 操作画面の札に、直すのに要るものと、直せない理由、次の手掛かりが書かれていること。

import { describe, expect, it } from 'vitest';
import { FACILITIES, RECORDS, SUPPLIES, type FacilityId } from '../src/content/matsue.ts';
import { begin, connect, discover, receive, repair, take, type Progress } from '../src/core/progress.ts';
import { planPanel, recordPanel, restoredPanel, sitePanel, storeRows, supplyRows, type Lead } from '../src/ui/panel.ts';

const cable = { points: [], reached: [], length: 100, nodes: [], from: null, to: null, via: null } as never;
const facility = (id: FacilityId) => FACILITIES.find((f) => f.id === id)!;
const districtOf = (id: FacilityId) => (facility(id).district === 'castle' ? '城下地区' : '白潟・駅前地区');
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const plan = (progress: Progress, id: FacilityId, lead: Lead | null = null) =>
  words(planPanel({ title: facility(id).name, detail: '', length: 500, bridges: [], detour: null }, progress, facility(id), districtOf(id), lead));
const site = (progress: Progress, id: FacilityId, lead: Lead | null = null) => words(sitePanel(progress, facility(id), districtOf(id), lead));
const run = (progress: Progress, id: FacilityId) => repair(connect(progress, id, cable), id, 0);

const withBase = run(begin(FACILITIES, SUPPLIES), 'base');
const withDepot = run(withBase, 'depot');
const ohashi: Lead = { supply: SUPPLIES.find(({ id }) => id === 'ohashi')!, length: 320 };

describe('施設の札', () => {
  it('行き先に選んだときに、必要なもの、直したあとの残りと地区の進み具合を見せる', () => {
    expect(plan(withBase, 'depot')).toContain('部品2個、電力1');
    expect(plan(withBase, 'depot')).toContain('部品は3個残る。城下地区は2/3になる');
    expect(plan(withDepot, 'park')).toContain('部品は1個残る。城下地区が復興する');
    expect(plan(withDepot, 'substation')).toContain('使える電力が3増える。部品は0個残る。白潟・駅前地区は1/3になる');
  });

  it('接続元が動いていなければ、先に動かす施設と、その場所を見るボタンを出す', () => {
    expect(plan(withBase, 'park')).toContain('先に資源回収所を動かすと、電気を送れます。 場所を見る');
    expect(plan(withDepot, 'station')).toContain('先に配電所を動かすと、電気を送れます。');
    expect(plan(withDepot, 'park')).not.toContain('場所を見る');
  });

  it('部品が足りなければ、足りない数と次の入荷を出し、届いたら修理のボタンに変わる', () => {
    const poor = connect({ ...withDepot, parts: 1 }, 'park', cable);
    expect(site(poor, 'park')).toContain('部品があと1個足りません。 次の入荷まで');
    expect(site(poor, 'park')).not.toContain('修理する 閉じる');
    expect(site(receive(poor, 120_000), 'park')).toContain('修理する 閉じる');
  });

  it('部品が足りなければ、近くの資材の手掛かりを出し、場所が分かったら道も見せる', () => {
    const poor = connect({ ...withDepot, parts: 1 }, 'park', cable);
    expect(site(poor, 'park', ohashi)).toContain('近くの資材の手掛かり 大橋のたもと');
    expect(site(poor, 'park', ohashi)).not.toContain('松江大橋の南詰');
    expect(site(discover(poor, 'ohashi'), 'park', ohashi)).toContain('近くの資材 松江大橋の南詰 320 m 道を見る');
    expect(site(connect(withDepot, 'park', cable), 'park', ohashi)).not.toContain('近くの資材');
  });

  it('動いている施設の札と倉庫に、これまでの入荷が出る', () => {
    const later = receive(withDepot, 240_000);
    expect(site(later, 'depot')).toContain('これまでに 2 個');
    expect(words(storeRows(later))).toBe('資源回収所 2個 整備工房 まだ動いていません');
  });

  it('最後の1か所では、両岸の明かりがそろうことを知らせる', () => {
    const rich = { ...withDepot, parts: 99 };
    const others = (['substation', 'workshop', 'station'] as const).reduce(run, rich);
    expect(plan(others, 'park')).toContain('城下地区が復興し、両岸の明かりがそろう');
    expect(plan(run(rich, 'park'), 'substation')).not.toContain('両岸');
  });

  it('松江駅が動くと、隣の駅の方向と距離、最終放送の記録が読める', () => {
    const board = site((['substation', 'station'] as const).reduce(run, { ...withDepot, parts: 99 }), 'station');
    expect(board).toContain('山陰本線 乃木 南西へ約2.4 km 東松江 東へ約6.2 km');
    expect(board).toContain('06:14　明日の始発に合わせて、時計を合わせました。'.replace('　', ' '));
  });
});

describe('資材と街の記録の札', () => {
  const rows = (progress: Progress) => words(supplyRows(progress));

  it('場所が分かるまでは手掛かりだけを出し、分かったら名前、受け取ったらその印に変わる', () => {
    expect(rows(withDepot)).toBe('公園の脇、堀の橋 手掛かり 大橋のたもと 手掛かり 工房の裏手 手掛かり 駅前の広場 手掛かり');
    const seen = discover(withDepot, 'ohashi');
    expect(rows(seen)).toContain('松江大橋の南詰 部品2個 工房の裏手 手掛かり');
    expect(rows(take(seen, 'ohashi'))).toContain('松江大橋の南詰 受け取りずみ 工房の裏手 手掛かり');
    expect(supplyRows(seen).match(/<button/g)).toHaveLength(1);
  });

  it('城山公園の札から、残りの資材の場所を見られる', () => {
    const withPark = run(withDepot, 'park');
    expect(site(withPark, 'park')).toContain('ベンチの向きを、お城が見える方へ戻しました。');
    expect(site(withPark, 'park')).toContain('残りの資材 4か所 を、地図に書き写しました。 場所を見る');
    expect(rows(withPark)).not.toContain('手掛かり');
    const empty = SUPPLIES.reduce((progress, { id }) => take(progress, id), withPark);
    expect(site(empty, 'park')).not.toContain('残りの資材');
  });

  it('街の記録は、歩いている途中なら続きを歩けるようにする', () => {
    const [chidori] = RECORDS;
    expect(words(recordPanel(chidori!, false))).toContain('千鳥橋の点検札 千鳥橋・街の記録');
    expect(words(recordPanel(chidori!, false))).toContain('閉じる 地図帳を開く');
    expect(words(recordPanel(chidori!, true))).toContain('続きを歩く 地図帳を開く');
  });
});

describe('復興完了の札', () => {
  const restored = (id: FacilityId) => words(restoredPanel({ title: districtOf(id), date: '2026年12月25日', last: facility(id), stamp: '', note: '' }));

  it('最後に直した施設に記録があれば、ここから読める', () => {
    expect(restored('park')).toContain('城下地区 復興完了 2026年12月25日 最後に直した施設 城山公園');
    expect(restored('park')).toContain('園芸ロボットの日誌を読む 地図帳を開く 街を歩く');
    expect(restored('station')).toContain('最終放送の記録を読む 地図帳を開く 街を歩く');
    expect(restored('workshop')).not.toContain('読む');
  });
});
