// 地図帳に、復興した地区、選んだ送電の道、見つけた街の記録だけが載ること。

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACILITIES, RECORDS, SUPPLIES } from '../src/content/matsue.ts';
import { bounds, isInside } from '../src/core/geo.ts';
import { openMap, project, type MapFile } from '../src/core/map-file.ts';
import { bridgesOn } from '../src/core/places.ts';
import { begin, connect, read, repair, type Progress } from '../src/core/progress.ts';
import { WalkGraph, type Spot } from '../src/core/walk-graph.ts';
import { atlasPages, spreadOf } from '../src/ui/atlas.ts';

const map = openMap(JSON.parse(readFileSync(new URL('../public/maps/matsue.json', import.meta.url), 'utf8')) as MapFile);
const graph = new WalkGraph(map);
const placeOf = (id: string): Spot => {
  const { lat, lon } = [...FACILITIES, ...RECORDS].find((place) => place.id === id)!;
  return graph.nearestNode(project(map.projection, lat, lon));
};
const source = { placeOf, bridgesOn: (route: Parameters<typeof bridgesOn>[2]) => bridgesOn(map, graph, route), look: () => {} };

const day = Date.UTC(2026, 11, 25, 3);
const run = (progress: Progress, id: string): Progress => {
  const from = FACILITIES.find((facility) => facility.id === id)!.source;
  return repair(from ? connect(progress, id, graph.route(placeOf(from), placeOf(id))!) : progress, id, day);
};
const start = { ...begin(FACILITIES, SUPPLIES), parts: 99 };
const withStation = ['base', 'depot', 'substation', 'station', 'workshop'].reduce(run, start);

/** 見開きの、地図と、地区ごとの文字と、送電の一覧 */
function open(progress: Progress, stamps = new Map<string, string>(), fresh = new Set<string>()) {
  const html = atlasPages(map, progress, source, stamps, fresh);
  const words = (part: string) => part.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const section = (name: string) => words(html.match(new RegExp(`<section class="${name}">(.*?)</section>`, 's'))![1]!);
  return { html, header: words(html.match(/<header>.*?<\/header>/s)![0]), castle: section('atlas-north'), station: section('atlas-south'), cables: section('atlas-cables') };
}

describe('見開き', () => {
  it('折り目が大橋川の上を通り、両方の地区が収まる', () => {
    const spread = spreadOf(map);
    const fold = (spread.top + spread.bottom) / 2;
    for (const { ring } of map.districts) {
      const { left, top, right, bottom } = bounds(ring);
      expect(left > spread.left && right < spread.right && top > spread.top && bottom < spread.bottom).toBe(true);
    }
    // 松江大橋の下を流れる川の、岸と岸の間
    const bridge = map.labels.find(({ text }) => text === '松江大橋')!;
    expect(map.water.some(([shore]) => isInside({ x: bridge.x, y: fold }, shore!))).toBe(true);
  });
});

describe('地区のページ', () => {
  it('復興するまでは稼働している施設の数を、復興したら日付と最後に直した施設を載せる', () => {
    expect(open(start).header).toBe('地図帳 松江駅周辺 復興完了 0/2 地区');
    expect(open(start).station).toContain('白潟・駅前地区 稼働施設 0/3');
    const { header, castle, station } = open(withStation);
    expect(header).toContain('復興完了 1/2 地区');
    expect(castle).toContain('城下地区 稼働施設 2/3');
    expect(station).toContain('白潟・駅前地区 2026年12月25日 復興 最後に直した施設 整備工房');
  });

  it('復興印は、印のある地区にだけ押し、初めて見せるものだけを動かす', () => {
    expect(open(withStation).html).not.toContain('atlas-stamp');
    const stamps = new Map([['station', 'data:,']]);
    expect(open(withStation, stamps, new Set(['station'])).html.match(/atlas-stamp is-new/g)).toHaveLength(1);
    expect(open(withStation, stamps).html).toContain('class="atlas-stamp"');
  });

  it('街の記録は、見つけたものだけを、見つけた地区に載せる', () => {
    const blank = '街の記録は、まだ見つけていません。';
    expect(open(withStation).castle).toContain(blank);
    expect(open(withStation).station).toContain(blank);
    const { castle, station, html } = open(read(withStation, 'lantern'));
    expect(castle).toContain(blank);
    expect(station).toContain('大灯籠の点検記録 青柳楼の大灯籠 火袋の掃除、済み。');
    expect(html.match(/atlas-mark/g)).toHaveLength(1);
  });
});

describe('送電の一覧', () => {
  it('電気を送った順に、選んだ道の長さと、渡った橋を載せる', () => {
    expect(open(start).cables).toBe('');
    expect(open(withStation).cables).toBe('電気を送った順 資源回収所 513 m 幸橋 配電所 811 m 東京橋、松江大橋 松江駅 1,032 m 整備工房 669 m');
    // 湖岸に送れば、その道が載る
    const lakeside = graph.route(placeOf('depot'), placeOf('substation'), placeOf('lantern'))!;
    const chosen = connect(['base', 'depot'].reduce(run, start), 'substation', lakeside);
    expect(open(chosen).cables).toContain('宍道湖大橋');
  });

  it('地図にも、送った数だけ線を引く', () => {
    const lines = open(withStation).html.match(/<path class="atlas-cable"/g)!;
    // 下敷きと上の線の2本ずつ
    expect(lines).toHaveLength(2 * 4);
  });
});
