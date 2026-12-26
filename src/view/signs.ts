// 地名と目印。地図の上の決まった地点に、画面では一定の大きさで表示する。

import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { FacilityId, Find } from '../content/matsue.ts';
import { distance, overlaps, type Box, type Point } from '../core/geo.ts';
import type { CityMap, District, Label, LabelKind } from '../core/map-file.ts';
import type { FacilityState } from '../core/progress.ts';
import type { Spot } from '../core/walk-graph.ts';
import type { Lens } from './camera.ts';
import { glowTexture } from './glow.ts';
import {
  CASTLE, CASTLE_LIT, CRATE, INSPECTION_TAG, LANTERN, LANTERN_LIT, STATE_ICONS, STATION_SIGN, STATION_SIGN_LIT, busGlyph, trialGlyph, facilityGlyph,
} from './pictures.ts';
import { WORKSHOP_COLOR } from './shop-signs.ts';
import { drawStamp } from './stamp.ts';

const FONT = '"BIZ UDPGothic", "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif';
const HALO = 0x0c131b;

/** 表示し始める縮尺（1 m あたりのピクセル数）。Label の rank に対応する。 */
const FROM_SCALE = { 1: 0, 2: 1.1, 3: 2.6 } as const;
/** 地区の名前は、街区より近づいたら消す。 */
export const DISTRICT_UNTIL = 0.95;

interface Look {
  size: number;
  color: number;
  spacing: number;
}

const LOOKS: Record<LabelKind, Look> = {
  water: { size: 13, color: 0x78a6cc, spacing: 4 },
  bridge: { size: 12, color: 0xd2e0ed, spacing: 0.5 },
  town: { size: 12, color: 0x8ba0b5, spacing: 2 },
  station: { size: 14, color: 0xf1f6fb, spacing: 1 },
  landmark: { size: 12, color: 0xc4d3e1, spacing: 0 },
  park: { size: 12, color: 0x8dbba3, spacing: 1 },
};
const WIDE_WATER: Look = { size: 17, color: 0x78a6cc, spacing: 6 };
const LANDMARK_NAME: Look = { size: 14, color: 0xe3ecf5, spacing: 0 };
const DISTRICT_NAME: Look = { size: 21, color: 0xe9f1f8, spacing: 7 };
const FACILITY_NAME: Look = { size: 13, color: 0xf4f8fc, spacing: 0 };
const STAMP_NOTE: Look = { size: 12, color: 0xd5e0ea, spacing: 0 };
const SUPPLY_NOTE: Look = { size: 12, color: 0xffdcae, spacing: 0 };
/** 作業所の札 */
const WORKSHOP_NOTE: Look = { size: 12, color: 0xe4f5ff, spacing: 0 };
/** まだ暗いバス停の札 */
const STOP_NOTE: Look = { size: 11.5, color: 0xd6ecfb, spacing: 0 };
const STOP_COLOR = 0x5fa9d6;
/** 一角の残りの棟数。取る前と、取ったあと。 */
const BLOCK_NOTE: Look = { size: 13, color: 0xd9ebfb, spacing: 0 };
const OWN_BLOCK_NOTE: Look = { size: 12, color: 0xffdcae, spacing: 0 };
/** 大仕事の札 */
const TRIAL_NOTE: Look = { size: 12, color: 0xffeac2, spacing: 0 };
const TRIAL_COLOR = 0xe9b85c;
/** これより近づいたら、一角の残りの棟数を消す。 */
const BLOCK_UNTIL = 7;
/** 一角の残りの棟数を、主人公機や札の下か上へずらす幅（ピクセル） */
const BLOCK_SHIFTS = [0, 26, -44];

/** 正面から見た絵で示す目印。lit は明かりがともったあとの絵、glow は包む光の直径（ピクセル）。 */
const PICTURES: Record<string, { picture: string; lit: string; glow: number }> = {
  '松江城 天守': { picture: CASTLE, lit: CASTLE_LIT, glow: 210 },
  青柳楼の大灯籠: { picture: LANTERN, lit: LANTERN_LIT, glow: 230 },
};

/** 施設の状態ごとの、印の色 */
const MARKS: Record<FacilityState, { fill: number; edge: number; glyph: string }> = {
  dark: { fill: 0x121b26, edge: 0xbfd1e2, glyph: '#eaf2f9' },
  powered: { fill: 0x2c1f10, edge: 0xffb866, glyph: '#ffdcae' },
  running: { fill: 0xffc86f, edge: 0xfff1d2, glyph: '#3d2608' },
};

/** 復興印の大きさ（画面のピクセル）と、押し下ろすのにかかる時間（秒） */
const STAMP_SIZE = 48;
const STAMP_FALL = 0.26;
/** 資材の箱と点検札を、道の上の主人公機と重ならないように離す幅（ピクセル） */
const ROADSIDE = 28;
/** 箱を開けてから、消えるまでの時間（秒） */
const OPENING = 1.5;

/** 重なったときに残す順。前にあるものほど優先する。 */
const ORDER = ['stamp', 'facility', 'trial', 'workshop', 'find', 'picture', 'facilityName', 'district', 'stop', 'block', 'bridge', 'station', 'water', 'landmark', 'park', 'town'] as const;
type SignKind = (typeof ORDER)[number];

/** 3Dの街で、地面や屋上からどれだけ上に置くか（m） */
const LIFTS: Record<SignKind, number> = {
  stamp: 45, facility: 17, trial: 0.6, workshop: 0.6, stop: 0.6, find: 1, picture: 5, facilityName: 17, district: 45, block: 15, bridge: 4, station: 5, water: 0, landmark: 3, park: 8, town: 12,
};
/** 3Dの街で、地点の真上に立てる文字。ほかは、文字の中心を地点に合わせる。 */
const STANDING: ReadonlySet<SignKind> = new Set(['landmark', 'park', 'facilityName']);

/** 文字を重ねる景色 */
export interface Backdrop {
  readonly lens: Lens;
  /** 上から見た地図か。3Dの街では、高さも使って置く。 */
  readonly isFlat: boolean;
  /** 見せ方を切り替えている途中か。その間は、文字を消しておく。 */
  readonly isChanging: boolean;
  heightAt(point: Point): number;
  /** そこにある建物のてっぺんの高さ（m）。なければ地面の高さ。 */
  roofAt(point: Point): number;
  /** 建物のてっぺんの高さ（m）。作業所では、クレーンの上まで。 */
  topOf(building: number): number;
}

interface Sign {
  kind: SignKind;
  at: Point;
  node: Container;
  /** この縮尺の間だけ表示する。 */
  from: number;
  until: number;
  isName: boolean;
  /** まだ見せない印か。見つけていない資材など。 */
  isHidden: boolean;
  /** at から見た、画面上で占める範囲 */
  box: Box;
  /** 縦にずらしてよい量。ふさがっていれば、次の位置を試す。 */
  shifts: readonly number[];
  shift: number;
  /** クリックで選べるもの */
  target: FacilitySign | FindSign | null;
  /** 作業所かバス停の札か、駅名標なら、その番号 */
  building: number | null;
  /** 3Dの街での位置。省くと at と同じ。 */
  body: Point | null;
  /** 3Dの街での高さ（m）。初めて使うときに調べる。 */
  z: number | null;
  /** 3Dの街に立体があるので、絵や印を出さないか */
  hasModel: boolean;
  /** 地点を示す点。3Dの街では、建物そのものが見えるので出さない。 */
  dot: Graphics | null;
}

/** 印を置く施設。train は、起動基地の代わりになる保守車両。 */
type MarkId = FacilityId | 'train';

export interface FacilitySign {
  facility: { readonly id: MarkId; readonly name: string };
  /** 施設の前の、道の上の位置 */
  at: Point;
  /** 3Dの街に立っている、施設そのものの位置。省くと at に置く。 */
  body?: Point;
}

/** 一角の上に置く、残りの棟数 */
export interface BlockSign {
  readonly block: number;
  readonly at: Point;
  readonly text: string;
  /** もう自分のものか */
  readonly isOwn: boolean;
}

/** 作業所の上に置く、Lv. を書いた札 */
export interface WorkshopSign {
  readonly building: number;
  readonly at: Point;
  readonly level: number;
}

/** バス停の札。まだ暗いものには名前を書き、直したものは印だけにする。 */
export interface StopSign {
  /** 修理の対象としての番号 */
  readonly site: number;
  readonly at: Point;
  readonly name: string;
  readonly isLit: boolean;
  /** 直したバス停から、次のバスが出るまでに直す棟数。もう出ていれば 0。 */
  readonly rest: number;
}

/** 大仕事の札 */
export interface TrialSign {
  readonly building: number;
  readonly at: Point;
  readonly text: string;
}

/** 道ばたに残された、資材の箱か街の記録 */
export interface FindSign {
  find: Find;
  at: Spot;
}

/** まだ場所が分からない、場所が分かっている、手が届く、受け取るか読むかし終えた */
export type FindState = 'hidden' | 'known' | 'near' | 'done';

interface Mark {
  /** 選んだときの輪 */
  ring: Graphics;
  /** 次に電気を送れる施設から広がる輪 */
  call: Graphics;
  face: Container;
}

interface FindMark {
  sign: Sign;
  state: FindState;
  body: Container;
  glow: Sprite;
  /** 手が届くときに、箱から広がる輪。街の記録にはない。 */
  call: Graphics | null;
  /** またたく点検灯。資材の箱にはない。 */
  lamp: Graphics | null;
  /** 箱を開けたときに浮かび上がる、受け取った数。街の記録にはない。 */
  gain: Container | null;
  /** 箱を開けた時刻（秒） */
  opened: number;
}

const move = ({ left, top, right, bottom }: Box, x: number, y: number): Box => ({ left: left + x, top: top + y, right: right + x, bottom: bottom + y });

/** 中身が変わったら、作り直す札 */
interface Note {
  readonly sign: Sign;
  readonly text: string;
}

export class Signs {
  readonly layer = new Container({ eventMode: 'none' });
  /** 始まりの画面では、天守などの目印だけを見せる。 */
  onlyPictures = true;
  showsNames = true;

  private readonly signs: Sign[] = [];
  private readonly marks = new Map<MarkId, Mark>();
  private readonly finds = new Map<string, FindMark>();
  /** 明かりがともった絵と、ともり始める時刻（秒） */
  private readonly litPictures = new Map<string, { picture: Container; glow: Sprite; size: number; from: number }>();
  /** 目印の絵と、その名前 */
  private readonly pictures = new Map<string, Sign[]>();
  /** 中身が変わる札。一角の番号か、作業所か大仕事の建物の番号か、バス停の番号で引く。 */
  private readonly notes = { block: new Map<number, Note>(), workshop: new Map<number, Note>(), stop: new Map<number, Note>(), trial: new Map<number, Note>() };
  /** 押した復興印と、押した時刻（秒） */
  private readonly stamps: { node: Container; from: number }[] = [];

  constructor(map: CityMap, facilities: readonly FacilitySign[], finds: readonly FindSign[]) {
    // 松江駅のように施設と同じ名前のものは、施設の印に付ける名前だけにする
    const facilityNames = facilities.map(({ facility }) => facility.name);
    for (const label of map.labels) this.addLabel(label, !facilityNames.includes(label.text));
    for (const { name, x, y } of map.districts) this.add('district', { x, y }, makeText(name, DISTRICT_NAME), { isName: true, until: DISTRICT_UNTIL, shifts: [0, -30, 30, -60] });
    for (const facility of facilities) this.addFacility(facility);
    for (const find of finds) this.addFind(find);
    this.arrange();
  }

  /** 画面上の点にある施設か、資材か、街の記録。印と名前のどちらでも選べる。 */
  targetAt(screen: Point): FacilitySign | FindSign | null {
    return this.signAt(screen, ({ target }) => target !== null)?.target ?? null;
  }

  /** 画面上の点に札のある、修理の対象の番号。作業所と、バス停と、駅名標を付けた駅。 */
  buildingAt(screen: Point): number | null {
    return this.signAt(screen, ({ building }) => building !== null)?.building ?? null;
  }

  private signAt(screen: Point, isWanted: (sign: Sign) => boolean): Sign | undefined {
    const spot = { left: screen.x - 3, top: screen.y - 3, right: screen.x + 3, bottom: screen.y + 3 };
    return this.signs.find((sign) => isWanted(sign) && !sign.isHidden && sign.node.visible && overlaps(move(sign.box, sign.node.x, sign.node.y), spot));
  }

  /** 目印の絵と名前を押すと、その建物を選べるようにする。 */
  linkPicture(text: string, building: number): void {
    for (const sign of this.pictures.get(text) ?? []) sign.building = building;
  }

  highlight(id: MarkId | null): void {
    for (const [facility, { ring }] of this.marks) ring.visible = facility === id;
  }

  /** 施設の状態に合わせて印を描き直す。isNext は、次に電気を送れるか。 */
  setState(id: MarkId, state: FacilityState, isNext: boolean): void {
    const { face, call } = this.marks.get(id)!;
    for (const child of face.removeChildren()) child.destroy();
    face.addChild(...drawFace(id, state));
    call.visible = isNext;
    // 動いている施設は、3Dの街では、立体の印がともって見える
    for (const sign of this.signs) if (sign.kind === 'facility' && (sign.target as FacilitySign).facility.id === id) sign.hasModel = state === 'running';
  }

  /** 資材の箱と点検札の見せ方を変える。 */
  setFind(id: string, state: FindState): void {
    const mark = this.finds.get(id)!;
    mark.state = state;
    mark.sign.isHidden = state === 'hidden' || (state === 'done' && mark.gain !== null);
  }

  /** 箱を開けて、受け取った数を浮かび上がらせる。 */
  openCrate(id: string, time: number): void {
    this.finds.get(id)!.opened = time;
  }

  /** 一角の残りの棟数を書き直す。一覧にない一角の数は消す。 */
  setBlocks(notes: readonly BlockSign[]): void {
    this.rewrite('block', notes.map(({ block, at, text, isOwn }) => ({
      key: block, text, make: () => this.add('block', at, makeText(text, isOwn ? OWN_BLOCK_NOTE : BLOCK_NOTE), { from: DISTRICT_UNTIL, until: BLOCK_UNTIL, shifts: BLOCK_SHIFTS }),
    })));
  }

  /** 作業所の札を書き直す。引いた景色でも、どこにあるかが分かるように、いつも出す。 */
  setWorkshops(workshops: readonly WorkshopSign[]): void {
    this.rewrite('workshop', workshops.map(({ building, at, level }) => ({
      key: building, text: `作業所 Lv.${level}`, make: () => this.add('workshop', at, workshopPlate(`作業所 Lv.${level}`), { building, shifts: [0, -28] }),
    })));
  }

  /** 大仕事の札を書き直す。向かう先の目印なので、引いた景色でも出す。 */
  setTrials(trials: readonly TrialSign[]): void {
    this.rewrite('trial', trials.map(({ building, at, text }) => ({
      key: building, text, make: () => this.add('trial', at, plate(text, trialGlyph('#ffd98a'), TRIAL_NOTE, TRIAL_COLOR), { building, shifts: [0, -28, -56] }),
    })));
  }

  /** 直せるバス停と、直したバス停の札を書き直す。 */
  setStops(stops: readonly StopSign[]): void {
    this.rewrite('stop', stops.map(({ site, at, name, isLit, rest }) => ({
      key: site, text: !isLit ? name : rest > 0 ? `あと${rest}棟` : '',
      make: () => this.add('stop', at, isLit ? (rest > 0 ? plate(`あと${rest}棟`, busGlyph('#ffd08a'), OWN_BLOCK_NOTE, 0xffd08a) : stopDisc()) : plate(name, busGlyph('#8fd6ff'), STOP_NOTE, STOP_COLOR), { building: site, from: isLit ? 0.55 : 0.42, shifts: [0, -28] }),
    })));
  }

  /** 中身の変わった札だけを作り直し、一覧にないものは消す。 */
  private rewrite(kind: keyof Signs['notes'], notes: readonly { key: number; text: string; make: () => Sign }[]): void {
    const kept = this.notes[kind];
    const drop = (key: number) => {
      const known = kept.get(key);
      if (!known) return;
      this.signs.splice(this.signs.indexOf(known.sign), 1);
      known.sign.node.destroy({ children: true });
      kept.delete(key);
    };
    for (const { key, text, make } of notes) {
      const known = kept.get(key);
      if (known?.text === text) continue;
      const sign = make();
      // 数だけが変わったときは、消えずに同じ所で入れ替わるようにする
      sign.node.alpha = known?.sign.node.alpha ?? 0;
      sign.shift = known?.sign.shift ?? 0;
      drop(key);
      kept.set(key, { sign, text });
    }
    const keys = new Set(notes.map(({ key }) => key));
    for (const key of [...kept.keys()]) if (!keys.has(key)) drop(key);
    this.arrange();
  }

  /** 目印の絵を、from 秒から少しずつ明るい絵に変える。絵のない名前なら何もしない。 */
  lightPicture(text: string, from: number): void {
    const lit = this.litPictures.get(text);
    if (lit) lit.from = Math.min(lit.from, from);
  }

  /** 地区の名前の横に復興印を押し、日付を添える。 */
  stamp(map: CityMap, district: District, note: string, from: number): void {
    const plain = this.signs.findIndex((sign) => sign.kind === 'district' && sign.at.x === district.x && sign.at.y === district.y);
    if (plain >= 0) this.signs.splice(plain, 1)[0]!.node.destroy({ children: true });

    const press = new Container();
    press.addChild(new Sprite({ texture: Texture.from(drawStamp(map, district, STAMP_SIZE)), anchor: 0.5, width: STAMP_SIZE, height: STAMP_SIZE }));
    const name = makeText(district.name, DISTRICT_NAME, -25);
    const date = makeText(note, STAMP_NOTE, 4);
    const texts = Math.max(name.width, date.width);
    const left = -(STAMP_SIZE + 8 + texts) / 2;
    press.x = left + STAMP_SIZE / 2;
    name.x = date.x = -left - texts / 2;
    // 明かりのともった家並みの上でも読めるように、暗い下敷きを置く
    const plate = new Graphics().roundRect(left - 9, -STAMP_SIZE / 2 - 6, STAMP_SIZE + texts + 24, STAMP_SIZE + 12, 9).fill({ color: HALO, alpha: 0.78 });
    const node = new Container();
    node.addChild(plate, press, name, date);
    this.add('stamp', district, node, { isName: true, until: DISTRICT_UNTIL, shifts: [0, -26, -52] });
    this.stamps.push({ node: press, from });
    this.arrange();
  }

  /**
   * robot のいる施設では、主人公機と重なる印を隠し、名前は足元にだけ置く。ほかの施設や目印の名前は、主人公機をよける。
   * covers は操作画面が覆っている範囲。文字が途中で切れないよう、そこには何も置かない。
   */
  update(view: Backdrop, robot: Point, covers: readonly Box[], seconds: number, time: number): void {
    const { lens, isFlat } = view;
    const screen = { left: 0, top: 0, right: lens.width, bottom: lens.height };
    const robotAt = lens.toScreen(robot, isFlat ? 0 : view.heightAt(robot));
    const fade = 1 - Math.exp(-seconds * 12);
    const body = move({ left: -18, top: -34, right: 18, bottom: 8 }, robotAt.x, robotAt.y);
    const taken = [...covers];
    /** 印を出せた施設。印がほかのものに隠れる間は、名前も出さない */
    const marked = new Set<Sign['target']>();
    for (const sign of this.signs) {
      const { node, kind } = sign;
      const at = isFlat ? sign.at : (sign.body ?? sign.at);
      const z = isFlat ? 0 : (sign.z ??= LIFTS[kind] + (kind === 'district' || kind === 'block' ? view.heightAt(at) : sign.building === null ? view.roofAt(at) : view.topOf(sign.building)));
      const { x, y: foot } = lens.toScreen(at, z);
      const y = isFlat || !STANDING.has(kind) ? foot : foot - sign.box.bottom - 3;
      // 斜めに見る街では、手前ほど大きく映る。それぞれの場所での縮尺で、出すかどうかを決める
      const scale = lens.scaleAt(at, z);
      if (sign.dot) sign.dot.visible = isFlat;
      const isModel = sign.hasModel && !isFlat;
      if (isModel && kind === 'facility') marked.add(sign.target);
      const isRobotHere = sign.target !== null && kind !== 'find' && distance({ x, y }, robotAt) < 24;
      const isWanted =
        !view.isChanging && !isModel && !sign.isHidden && scale >= sign.from && scale < sign.until &&
        (this.showsNames || !sign.isName) && (!this.onlyPictures || (kind === 'picture' && isFlat)) &&
        !(isRobotHere && kind === 'facility') && !(kind === 'facilityName' && !isRobotHere && !marked.has(sign.target));
      const canMove = sign.shifts.length > 1 && !isRobotHere;
      const free = isWanted ? this.findPlace(sign, x, y, canMove ? sign.shifts : [0], screen, canMove ? [...taken, body] : taken) : null;
      if (free) taken.push(free);
      if (free && kind === 'facility') marked.add(sign.target);
      node.alpha += ((free ? 1 : 0) - node.alpha) * fade;
      if (!free && node.alpha < 0.02) node.alpha = 0;
      node.visible = node.alpha > 0;
      node.position.set(Math.round(x), Math.round(y + sign.shift));
    }

    const wave = (time / 2.6) % 1;
    for (const { call } of this.marks.values()) {
      call.scale.set(1 + wave * 0.75);
      call.alpha = (1 - wave) ** 1.5;
    }
    for (const { picture, glow, size, from } of this.litPictures.values()) {
      picture.alpha = Math.min(1, Math.max(0, (time - from) / 0.9));
      // ともった瞬間は光が大きく広がり、ゆっくり落ち着く
      const burst = time > from ? Math.exp((from - time) * 0.9) : 0;
      glow.alpha = picture.alpha * (0.75 + 0.25 * burst);
      glow.width = glow.height = size * (1 + 1.6 * burst * picture.alpha);
    }
    for (const mark of this.finds.values()) this.animate(mark, lens, fade, time);
    for (const { node, from } of this.stamps) {
      const fall = Math.min(1, Math.max(0, (time - from) / STAMP_FALL));
      const settle = Math.min(1, Math.max(0, (time - from - STAMP_FALL) / 0.22));
      node.alpha = fall;
      node.scale.set(fall < 1 ? 3.6 - 2.68 * fall ** 2 : 0.92 + 0.08 * settle);
    }
  }

  /** 空いている位置を探す。画面からはみ出すか、どこもふさがっていれば null。 */
  private findPlace(sign: Sign, x: number, y: number, shifts: readonly number[], screen: Box, taken: readonly Box[]): Box | null {
    const isFree = (shift: number, room: number) => {
      const box = move(sign.box, x, y + shift);
      const wider = { ...box, left: box.left - room, right: box.right + room };
      const isWhole = box.left >= screen.left && box.right <= screen.right && box.top >= screen.top && box.bottom <= screen.bottom;
      return isWhole && !taken.some((other) => overlaps(wider, other));
    };
    // 望ましい位置へ戻るのは、横に余裕があるときだけにする。境目で行き来すると、ちらついて見える
    const shift = shifts.find((s) => isFree(s, s === sign.shift ? 0 : 12)) ?? shifts.find((s) => isFree(s, 0));
    if (shift === undefined) return null;
    sign.shift = shift;
    return move(sign.box, x, y + shift);
  }

  /** 資材の箱は、手が届くところまで来ると光り、開けるとはじけて消える。点検灯は、読むまでまたたく。 */
  private animate({ sign, state, body, glow, call, lamp, gain, opened }: FindMark, camera: Lens, fade: number, time: number): void {
    const isNear = state === 'near';
    const beat = 0.5 + 0.5 * Math.sin(time * 4.4);
    if (lamp) {
      const blink = state === 'done' ? 0.7 : twinkle(time);
      lamp.alpha = blink;
      glow.alpha = blink * (isNear ? 1 : 0.6);
      glow.width = glow.height = isNear ? 96 : 58;
      return;
    }
    glow.alpha += ((isNear ? 0.75 + 0.25 * beat : 0) - glow.alpha) * fade;
    glow.width = glow.height = 120 + 20 * beat;
    const wave = (time / 1.5) % 1;
    call!.scale.set(1 + wave * 0.8);
    call!.alpha = isNear ? (1 - wave) ** 1.5 : 0;
    const passed = time - opened;
    if (passed > OPENING) return;
    // 箱の印はもう片付いているので、数が浮かび上がる間だけ、もう一度見せる
    const { x, y } = camera.toScreen(sign.at);
    sign.node.position.set(Math.round(x), Math.round(y));
    sign.node.visible = true;
    sign.node.alpha = 1;
    body.scale.set(1 + 0.5 * Math.min(1, passed / 0.16));
    body.alpha = Math.max(0, 1 - passed / 0.28);
    glow.alpha = Math.max(0, 1 - passed / 0.6);
    gain!.y = -30 - 26 * Math.min(1, passed / OPENING) ** 0.5;
    gain!.alpha = Math.min(1, (OPENING - passed) / 0.5);
  }

  private addLabel({ kind, text, x, y, rank }: Label, hasOwnName: boolean): void {
    const at = { x, y };
    const from = FROM_SCALE[rank];
    const picture = kind === 'station' ? { picture: STATION_SIGN, lit: STATION_SIGN_LIT, glow: 130 } : PICTURES[text];
    if (picture) {
      const scale = kind === 'station' ? 0.82 : 0.95;
      const node = standing(picture.picture, scale);
      const options = { from };
      const signs = [this.add('picture', at, node, { ...options, hasModel: kind !== 'station' })];
      this.pictures.set(text, signs);
      if (hasOwnName) signs.push(this.addNameUnder(node, kind, at, makeName(text, kind === 'station' ? LOOKS.station : LANDMARK_NAME), options));
      if (picture.lit) this.addLitPicture(text, node, standing(picture.lit, scale), picture.glow);
    } else if (kind === 'landmark') {
      const node = makeText(text, LOOKS.landmark, 3);
      const dot = node.addChild(new Graphics().circle(0, 0, 2.6).fill(LOOKS.landmark.color));
      this.add(kind, at, node, { from, isName: true, dot });
    } else {
      // 橋の名前は、渡る経路と重ならないように少し下げる
      this.add(kind, at, makeText(text, kind === 'water' && rank === 1 ? WIDE_WATER : LOOKS[kind], kind === 'bridge' ? 7 : undefined), { from, isName: true });
    }
  }

  /** 暗い絵に、明るい絵と光の輪を重ねておく。大きさを測ったあとに足すので、地名をよける範囲は変わらない。 */
  private addLitPicture(text: string, node: Container, picture: Container, size: number): void {
    const glow = new Sprite({ texture: glowTexture(), anchor: 0.5, blendMode: 'screen', alpha: 0 });
    glow.y = -10;
    picture.alpha = 0;
    node.addChildAt(glow, 0);
    node.addChild(picture);
    this.litPictures.set(text, { picture, glow, size, from: Infinity });
  }

  /** 道の脇に、資材の箱か点検札を立てる。 */
  private addFind(target: FindSign): void {
    const { find, at } = target;
    const isSupply = find.kind === 'supply';
    const body = standing(isSupply ? CRATE : INSPECTION_TAG, 0.9);
    if (isSupply) body.addChild(makeText(`部品${find.parts}`, SUPPLY_NOTE, 11));
    const node = new Container();
    node.addChild(body);
    node.pivot.x = -find.side * ROADSIDE;
    const sign = this.add('find', at, node, { target, isHidden: true });

    // 光と数は、大きさを測ったあとに足す。ほかの地名をよける範囲を広げないため
    const glow = new Sprite({ texture: glowTexture(), anchor: 0.5, blendMode: 'screen', alpha: 0 });
    glow.y = isSupply ? -3 : -13;
    node.addChildAt(glow, 0);
    const call = isSupply ? new Graphics().circle(0, 0, 19).stroke({ width: 2, color: 0xffd9a0 }) : null;
    if (call) {
      call.y = -3;
      node.addChildAt(call, 1);
    }
    const lamp = isSupply ? null : new Graphics().circle(0, -13.4, 2.9).fill(0xffe7ae).circle(0, -13.4, 1.4).fill(0xffffff);
    const gain = isSupply ? makeText(`＋${find.parts}`, { size: 19, color: 0xffe3b8, spacing: 0 }) : null;
    if (gain) gain.alpha = 0;
    if (lamp ?? gain) node.addChild((lamp ?? gain)!);
    this.finds.set(find.id, { sign, state: 'hidden', body, glow, call, lamp, gain, opened: -Infinity });
  }

  private addFacility(sign: FacilitySign): void {
    const { facility, at, body = null } = sign;
    const face = new Container();
    face.addChild(...drawFace(facility.id, 'dark'));
    const ring = new Graphics().circle(0, 0, 21).stroke({ width: 2.5, color: 0xa8dcff });
    ring.visible = false;
    const mark = new Container();
    mark.addChild(face, ring);
    this.add('facility', at, mark, { target: sign, body });
    this.addNameUnder(mark, 'facilityName', at, makeName(facility.name, FACILITY_NAME), { target: sign, body });

    const call = new Graphics().circle(0, 0, 17).stroke({ width: 2, color: 0xffb866 });
    call.visible = false;
    mark.addChildAt(call, 0);
    this.marks.set(facility.id, { ring, call, face });
  }

  /** 印や絵の下に名前を置く。下がふさがっているときは上に置く。 */
  private addNameUnder(mark: Container, kind: SignKind, at: Point, name: Container, options: Partial<Sign>): Sign {
    const { minY, maxY } = mark.getLocalBounds();
    const { height } = name;
    name.pivot.y = -(maxY + 1);
    return this.add(kind, at, name, { ...options, isName: true, shifts: [0, minY - maxY - 2 - height] });
  }

  private add(kind: SignKind, at: Point, node: Container, options: Partial<Sign>): Sign {
    const { minX, minY, maxX, maxY } = node.getLocalBounds();
    const { x, y } = node.pivot;
    const box = { left: minX - x, top: minY - y, right: maxX - x, bottom: maxY - y };
    node.alpha = 0;
    const sign: Sign = { kind, at, node, box, from: 0, until: Infinity, isName: false, isHidden: false, shifts: [0], shift: 0, target: null, building: null, body: null, z: null, hasModel: false, dot: null, ...options };
    this.signs.push(sign);
    return sign;
  }

  /** 優先する順に並べ、優先するものほど手前に描く。 */
  private arrange(): void {
    this.signs.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    for (const sign of [...this.signs].reverse()) this.layer.addChild(sign.node);
  }
}

/** 施設の印。未接続は輪郭だけ、要修理は工具、稼働中は明かりのついた窓を添える。 */
function drawFace(id: MarkId, state: FacilityState): Container[] {
  const { fill, edge, glyph } = MARKS[state];
  const disc = new Graphics().circle(0, 0, 15).fill({ color: fill, alpha: 0.95 }).stroke({ width: 1.8, color: edge });
  const picture = new Graphics().svg(facilityGlyph(id, glyph));
  picture.scale.set(0.78);
  picture.position.set(-12 * 0.78, -12 * 0.78);
  if (state === 'dark') return [disc, picture];
  const badge = new Graphics().svg(STATE_ICONS[state]);
  badge.position.set(5, 3);
  return [disc, picture, badge];
}

const workshopPlate = (text: string) => plate(text, facilityGlyph('workshop', '#c9ecff'), WORKSHOP_NOTE, WORKSHOP_COLOR);

/** 直したバス停の、丸い印 */
function stopDisc(): Container {
  const glyph = new Graphics().svg(busGlyph('#3d2608'));
  glyph.scale.set(0.58);
  glyph.position.set(-12 * 0.58, -18 - 12 * 0.58);
  const node = new Container();
  node.addChild(new Graphics().circle(0, -18, 10).fill(0xffd08a).stroke({ width: 1.6, color: HALO, alpha: 0.85 }), glyph);
  return node;
}

/** 印と文字の札。地点の少し上に浮かび、下の角で地点を指す。 */
function plate(text: string, picture: string, look: Look, color: number): Container {
  const [BOTTOM, HEIGHT, GLYPH] = [-11, 24, 17];
  const name = makeText(text, look, BOTTOM - HEIGHT + 5);
  const half = (GLYPH + 4 + name.width) / 2;
  name.x = half - name.width / 2;
  const glyph = new Graphics().svg(picture);
  glyph.scale.set(GLYPH / 24);
  glyph.position.set(-half, BOTTOM - HEIGHT / 2 - GLYPH / 2);
  const board = new Graphics()
    .roundRect(-half - 7, BOTTOM - HEIGHT, half * 2 + 13, HEIGHT, HEIGHT / 2).fill({ color: HALO, alpha: 0.86 }).stroke({ width: 1.4, color, alpha: 0.9 })
    .poly([-5, BOTTOM + 0.7, 5, BOTTOM + 0.7, 0, BOTTOM + 7]).fill({ color, alpha: 0.9 });
  const node = new Container();
  node.addChild(board, glyph, name);
  return node;
}

/** 地点に立つ絵。足元が地点より少し下に来る。 */
function standing(picture: string, scale: number): Container {
  const drawing = new Graphics().svg(picture);
  const { minX, minY, maxX, maxY } = drawing.getLocalBounds();
  drawing.scale.set(scale);
  drawing.position.set((-(minX + maxX) / 2) * scale, -(minY + (maxY - minY) * 0.6) * scale);
  const node = new Container();
  node.addChild(drawing);
  return node;
}

/** 点検灯のまたたき。続けて2度光り、しばらく休む。 */
function twinkle(time: number): number {
  const t = time % 2.2;
  const flash = (at: number) => (t > at ? Math.exp((at - t) * 6) : 0);
  return Math.min(1, 0.12 + flash(0) + flash(0.34));
}

const makeName = (text: string, look: Look) => makeText(text, look, 0);

/** top は、地点から文字の上端までの長さ。省くと、文字の中心を地点に合わせる。 */
function makeText(text: string, look: Look, top?: number): Container {
  const label = new Text({
    text,
    style: {
      fontFamily: FONT,
      fontSize: look.size,
      fill: look.color,
      letterSpacing: look.spacing,
      stroke: { color: HALO, width: 3.5, join: 'round' },
      padding: 4,
    },
  });
  label.position.set(-Math.round((label.width - look.spacing) / 2), Math.round(top ?? -label.height / 2));
  const node = new Container();
  node.addChild(label);
  return node;
}
