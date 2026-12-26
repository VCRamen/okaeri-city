// 地図の上に重ねる操作画面。文字の多い部分は、PixiJS ではなく HTML で作る。

import type { TownPlan } from '../content/plan.ts';
import { overlaps, type Box, type Point } from '../core/geo.ts';
import { BALANCE } from '../core/balance.ts';
import type { BlockPace, Crew } from '../core/crew.ts';
import type { CityMap } from '../core/map-file.ts';
import type { Size } from '../core/repair/job.ts';
import type { BlockCount } from '../core/territory.ts';
import type { Bgm } from '../sound/bgm.ts';
import { isSure } from './ask.ts';
import { goalOf, routeMap, type RouteShown } from './cards.ts';
import { escape, meters } from './panel.ts';
import { soundControl, soundPanel } from './sound.ts';
import { KEEP_ICON } from './keeper.ts';
import { TOWNS_ICON } from './town-picker.ts';

export interface HudActions {
  /** 目を覚ますか、続きから始める。 */
  start(): void;
  /** 保存を消して、最初から始める。 */
  restart(): void;
  byHand(): void;
  atOnce(): void;
  /** 選んだ建物を、仲間に頼む。 */
  ask(): void;
  /** 選んだ建物へ延ばす、道の灯を選ぶ。 */
  toLamp(): void;
  /** 大仕事の建物を選ぶ。続けて押すと、次の1件へ進む。 */
  toTrial(): void;
  /** 一角をまとめて頼む内訳を、出すか、しまう。 */
  plan(isShown: boolean): void;
  /** 内訳に出した建物を、まとめて頼む。 */
  askAll(): void;
  /** 選んだ建物を、作業所にする。 */
  host(): void;
  /** 作業所にたまっている鉄骨を、全部受け取る。 */
  collect(): void;
  /** 選んだ作業所をたたむ。 */
  unhost(): void;
  /** 選んだ作業所で、その大きさの骨組みを手で組み立てる。 */
  make(size: Size): void;
  /** 選んだ作業所の加工を、仲間に times 回頼む。 */
  askSteel(times: number): void;
  /** 選んだ店か作業所の強化を、手で取り付ける。 */
  raise(): void;
  /** 強化の取り付けを、仲間に頼む。 */
  askRaise(): void;
  /** 起動基地を強化して、明かりの届く距離を延ばす。手で取り付けるか、仲間に頼む。 */
  stretch(): void;
  askStretch(): void;
  toBase(): void;
  /** 線路の工事を、手で進めるか、仲間に頼む。 */
  layTrack(): void;
  askTrack(): void;
  /** 隣の街へ、列車で発車する。 */
  depart(): void;
  /** 開通した区間を通って、隣の街へすぐに移る。 */
  travel(): void;
  /** 駅の記録を、開くか閉じる。 */
  diary(): void;
  /** 駅のまわりで、直せる建物を選ぶ。 */
  toAround(): void;
  /** 選んだバス停のまわりで、いま直せる建物を選ぶ。 */
  toBeside(): void;
  toStation(): void;
  /** その番号のバス停へ、バスで行く。 */
  ride(stop: number): void;
  /** 作業所にできる建物を選ぶ。続けて押すと、次の候補へ進む。 */
  toHost(): void;
  /** 作業所を選ぶ。続けて押すと、次の作業所へ進む。 */
  toWorkshop(): void;
  /** 強化できる店を選ぶ。続けて押すと、次の店へ進む。 */
  toShop(): void;
  closeCard(): void;
  /** 次に直せる、いちばん近い建物を選ぶ。 */
  next(): void;
  zoom(factor: number): void;
  showRobot(): void;
  showAll(): void;
  /** 街を選ぶ画面を開く。 */
  towns(): void;
  /** 続きを移す画面を開く。 */
  keep(): void;
  /** 出典とライセンスの画面を開く。 */
  credits(): void;
  /** 切り替えたあと、地名が出ているかを返す。 */
  toggleNames(): boolean;
  /** 街を回す。画面の上で、1 なら右回り、-1 なら左回りに見える。 */
  turn(way: number): void;
  /** 北を上にする。 */
  faceNorth(): void;
  /** 3Dの街と、上から見た地図を切り替える。 */
  toggleMap(): void;
}

/** 始まりの画面に出す、保存した街のようす */
export interface Kept {
  readonly repaired: number;
  readonly taken: number;
  readonly savedAt: number;
  /** いまの作業力。閉じている間に戻った分を含む。 */
  readonly wp: number;
  readonly workshops: number;
  readonly steel: number;
}

/** 左上に出し続ける、いまの状況 */
export interface Status {
  /** いまいる一角の町名と、直した数 */
  readonly town: string;
  readonly count: BlockCount;
  /** いまいる一角の建物が生む、作業力の戻る速さ */
  readonly pace: BlockPace;
  /** 地区ごとの、取った一角と、そのうち全棟を直した一角の数 */
  readonly districts: readonly { readonly name: string; readonly taken: number; readonly filled: number; readonly total: number }[];
  readonly parts: number;
}

/** 左上に出す、鉄骨と作業所のこと */
export interface Works {
  /** 手持ちの鉄骨（本） */
  readonly steel: number;
  /** 作業所を、あと何軒作れるか */
  readonly room: number;
  /** 作業所にひとりでにたまっている鉄骨と、たまる上限（本） */
  readonly ready: number;
  readonly hold: number;
  /** この街にある作業所と、強化できる店の数 */
  readonly workshops: number;
  readonly shops: number;
  /** 直した建物から、明かりの届く距離（m） */
  readonly reach: number;
  /** この街の大仕事の、終えた件数と全部の件数、いまの強化の上限。ほかの街にだけある街では null、まだどこにもなければ none。 */
  readonly trials: { readonly done: number; readonly total: number; readonly top: number } | 'none' | null;
}

/** 左上に出す、駅と線路の進み */
export interface RailwayStatus {
  /** いま進めていることと、その進み */
  readonly title: string;
  readonly count: string;
  /** 駅を選ぶボタンに添える言葉 */
  readonly note: string;
  /** 線路がつながったあとの路線図。まだなら null。 */
  readonly route: RouteShown | null;
  /** 直せる駅のない街か。ボタンを灰色にする。 */
  readonly isClosed?: boolean;
}

/** 右上の地図の下に出す、操作の手引き */
const HELP = { deep: '左ドラッグで移動、右ドラッグで向き、\nホイールで遠近', flat: 'ドラッグで移動、ホイールで拡大と縮小' };
/** 目盛りに使う距離（m） */
const SCALE_STEPS = [5, 10, 20, 50, 100, 200, 500, 1000];
/** 札と建物の間、札と画面の端の間（ピクセル） */
const CARD_GAP = 16;
const EDGE = 12;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export class Hud {
  /** 操作画面が覆っている範囲（画面のピクセル）。地図の文字は、ここをよける。 */
  covers: readonly Box[] = [];
  /** 右上の小さな地図を描く所 */
  readonly minimap: HTMLCanvasElement;
  /** 操作画面に囲まれた、地図のよく見える範囲 */
  clearing: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  /** 端末で、動きを減らすように設定されているか */
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly root: HTMLElement;
  private readonly card: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly needle: HTMLElement;
  private readonly actions: HudActions;
  private panels: readonly Box[] = [];
  private cardSize = { width: 0, height: 0 };
  /** 札の上の端から、いちばん上のボタンの列の真ん中まで。札の中身が変わっても、ボタンが動かないように、ここを選んだものの高さにそろえる。 */
  private cardAxis = 0;
  /** 札を置くのに空けておく高さ。説明が減って札が縮んでも、開いている間は狭めないので、ボタンが動かない。 */
  private cardRoom = 0;
  private timer = 0;
  private parts: number | null = null;
  private mates: number | null = null;
  private pace: number | null = null;
  private steel: number | null = null;
  private cardText = '';
  private routeText = '';

  /** isArriving は、隣の街から着いたところか。始まりの画面を出さずに、暗い所から明るくする。 */
  constructor(root: HTMLElement, map: CityMap, plan: TownPlan, actions: HudActions, kept: Kept | null, isBroken: boolean, has3d: boolean, isArriving: boolean, bgm: Bgm) {
    const { base, station } = plan;
    const stationName = station?.name ?? plan.stationName ?? '駅';
    this.root = root;
    this.actions = actions;
    root.innerHTML = `
      <section class="title">
        <p class="title-place">${plan.prefecture}${plan.city.name}</p>
        <h1>おかえりを待つ街</h1>
        <p class="title-lead">人々がいつでも帰ってこられるように、<br>街を維持してください。</p>
        <p class="title-buttons">
          <button type="button" class="primary" data-do="start">${kept ? '続きから' : '目を覚ます'}</button>
          ${kept ? '<button type="button" data-do="restart">最初から</button>' : ''}
          <button type="button" data-do="towns">${TOWNS_ICON}街を選ぶ</button>
          <button type="button" data-do="keep">${KEEP_ICON}続きを移す</button>
        </p>
        ${kept ? `<p class="title-kept">直した建物 <b>${kept.repaired}棟</b>　取った一角 <b>${kept.taken}か所</b>${kept.repaired > 0 ? `　作業力 <b>${Math.floor(kept.wp)} WP</b>` : ''}${kept.workshops > 0 ? `<br>作業所 <b>${kept.workshops}軒</b>　鉄骨 <b>${kept.steel}本</b>` : ''}<br>${savedAt(kept.savedAt)}に保存　いまいる街 <b>${plan.name}</b></p>` : ''}
        ${isBroken ? '<p class="title-broken">前の記録を読めなかったので、最初から始めます。読めなかった記録は、消さずに別に残してあります。</p>' : ''}
        <ul class="title-note">
          <li>実在の地図から作った${plan.name}の街を、1棟ずつ直して、暗い街に明かりを戻していくゲームです。</li>
          <li>起動基地を動かし、縁が青く光る建物を選んで、パズルを解いて直します。</li>
          <li>直した建物では、眠っていたロボットが仲間になり、次の建物を頼めるようになります。</li>
          <li>まとまった一角に明かりが戻ると作業所を作れて、明かりの届く距離を延ばせます。${station ? '線路を直せば、列車で隣の街へも行けます。' : ''}</li>
          <li>PCのブラウザーで、マウスとキーボードを使って遊びます。無料で、登録はいりません。</li>
          <li>続きは、このブラウザーに自動で残ります。閲覧データを消すと続きも消えるので、控えは「続きを移す」で取れます。</li>
        </ul>
        <p class="title-next"><a href="./repair.html">修理のパズルだけを試す</a><button type="button" data-do="credits">出典とライセンス</button></p>
      </section>
      <div class="side playing">
        <section class="status" aria-label="いまの状況">
          <div class="block-view">
            <p class="here"><span class="here-title"></span><b class="here-count"></b></p>
            <div class="meter" aria-hidden="true"><i></i></div>
            <p class="here-rest"></p>
            <p class="here-pace" title="この一角の建物が、1時間に戻す作業力です。一角の半分より多くを直すと${BALANCE.blockRate.half}倍、全棟を直すと${BALANCE.blockRate.full}倍になります" hidden><span>この一角</span><span><b></b><i></i></span></p>
          </div>
          <div class="town-view" hidden>
            <p class="here"><span class="here-title">${plan.title}</span></p>
            <table><caption>取った一角</caption><tbody></tbody></table>
          </div>
          <p class="parts-line">部品<b class="parts"></b></p>
          <div class="crew" title="仲間に建物を頼むのに使います。時間がたつと戻り、手で直しきるとふえます。戻る速さは、建物を直すほど上がります。店と飲食店は、とくに大きく上がります" hidden>
            <p class="crew-line"><span>作業力<small class="wp-full" hidden>満タン</small></span><span><b class="wp"></b><small class="wp-limit"></small></span></p>
            <div class="wp-meter" aria-hidden="true"><i></i></div>
            <p class="crew-line crew-more"><span>仲間 <b class="mates"></b></span><span class="wp-pace"></span></p>
          </div>
          <div class="works" hidden>
            <p class="crew-line">鉄骨<b class="steel"></b></p>
            <div class="works-ways">
              <button type="button" class="collect" data-do="collect" title="作業所では、何もしなくても、1軒につき1時間に1本ずつ鉄骨ができます。いっぱいになると、受け取るまで止まります">できた鉄骨を受け取る<span></span></button>
              <button type="button" class="to-host" data-do="toHost" title="直した建物の中から、作業所にする1軒を選びます。続けて押すと、次の候補へ進みます">作業所を選ぶ<span></span></button>
              <button type="button" data-do="toWorkshop" title="作業所を選びます。続けて押すと、次の作業所へ進みます">作業所へ</button>
              <button type="button" data-do="toShop" title="強化できる店を選びます。続けて押すと、次の店へ進みます">強化する店へ</button>
              <button type="button" class="to-base" data-do="toBase" title="${base.name}を強化すると、直した建物から明かりの届く距離が延びます">${base.name}へ<span></span></button>
              <button type="button" class="to-trial" data-do="toTrial" title="城や神社を、自分の手で、何段かに分けて直します。終えると、店と作業所の強化の上限が上がります">大仕事へ<span></span></button>
            </div>
          </div>
          <div class="works railway" hidden>
            <p class="crew-line"><span class="railway-title"></span><b class="railway-count"></b></p>
            <div class="railway-route"></div>
            <div class="works-ways">
              <button type="button" data-do="toStation" title="${stationName}を選びます">${stationName}へ<span class="railway-note"></span></button>
              <button type="button" class="travel" data-do="travel" title="開通した線路で、${station?.to ?? '隣'}の街へすぐに移ります。何も使いません" hidden>${station?.to ?? '隣'}へ行く</button>
            </div>
          </div>
        </section>
      </div>
      <section class="map-panel playing" aria-label="街全体の地図">
        <canvas class="minimap" title="押した所へ、見ている場所を移します"></canvas>
        <div class="map-buttons"${has3d ? '' : ' hidden'}>
          <button type="button" data-do="turnLeft" aria-label="左回りに回す" title="街を左回りに回します（Q）">↺</button>
          <button type="button" class="compass" data-do="faceNorth" aria-label="北を上にする" title="北を上にします"><svg viewBox="-10 -10 20 20" aria-hidden="true"><path d="M0-8 4 0H-4Z" fill="#ff9e7a"/><path d="M0 8 4 0H-4Z" fill="#8fa5ba"/></svg></button>
          <button type="button" data-do="turnRight" aria-label="右回りに回す" title="街を右回りに回します（E）">↻</button>
          <button type="button" class="toggle-map" data-do="toggleMap" title="3Dの街と、上から見た地図を切り替えます（M）">地図を広げる</button>
        </div>
        <p class="map-help"></p>
      </section>
      <section class="site-card playing" aria-label="選んでいる建物" hidden></section>
      <p class="banner" role="status"></p>
      <div class="bottom playing"><p class="notice" role="status" hidden></p></div>
      <div class="tools playing">
        <button type="button" class="to-towns" data-do="towns" title="ほかの街へ移ります。いまの街の続きは残ります">${TOWNS_ICON}街を選ぶ</button>
        <button type="button" class="next" data-do="next" title="いちばん近い、直せる建物を選びます（N）">次の建物</button>
        <button type="button" data-do="zoomIn" aria-label="拡大">＋</button>
        <button type="button" data-do="zoomOut" aria-label="縮小">－</button>
        <button type="button" data-do="showRobot">現在地</button>
        <button type="button" data-do="showAll">街全体</button>
        <button type="button" data-do="toggleNames">地名を隠す</button>
${bgm.hasTracks || import.meta.env.DEV ? '        <button type="button" popovertarget="sound-panel">音量</button>\n' : ''}      </div>
      <div class="scale playing" aria-hidden="true"><span></span></div>
      <p class="credit">地図データ <a target="_blank" rel="noopener"></a></p>
      <div class="shade${isArriving ? ' is-dark' : ''}" aria-hidden="true"></div>`;
    const link = this.find<HTMLAnchorElement>('.credit a');
    link.textContent = map.attribution;
    link.href = map.source;
    if (bgm.hasTracks) this.find('.title-buttons').append(soundControl(bgm));
    root.append(soundPanel(bgm));
    this.card = this.find('.site-card');
    this.notice = this.find('.notice');
    this.minimap = this.find('.minimap');
    this.needle = this.find('.compass svg');
    root.addEventListener('click', (event) => this.press(event));
    addEventListener('keydown', (event) => {
      const isTyping = event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]');
      if (event.key.toLowerCase() === 'n' && !isTyping && root.classList.contains('is-playing')) actions.next();
    });

    const [side, bottom, tools] = [this.find('.side'), this.find('.bottom'), this.find('.tools')];
    const panels = [side, this.find('.map-panel'), bottom, tools, ...root.querySelectorAll('.scale, .scale span, .credit')];
    const watcher = new ResizeObserver(() => {
      this.panels = panels.map((panel) => panel.getBoundingClientRect());
      this.measureCard();
      this.clearing = { left: 0, top: 0, right: tools.getBoundingClientRect().left, bottom: innerHeight - 30 };
      this.covers = this.panels;
    });
    for (const element of [root, this.card, ...panels]) watcher.observe(element);
  }

  /** 左上の状況と、右上の地図が覆っている範囲。札と、見せたい建物は、ここをよける。 */
  get corners(): readonly Box[] {
    return this.panels.slice(0, 2);
  }

  /** 題字を消し、操作画面を出す。 */
  begin(): void {
    this.root.classList.add('is-playing');
    this.find('.title').inert = true;
  }

  /** 3Dを描けなくなったので、3Dのための操作をしまう。 */
  leave3d(): void {
    this.find('.map-buttons').hidden = true;
  }

  /** いまいる一角、地区ごとの数、手持ちの部品を書き直す。 */
  showStatus({ town, count, pace, districts, parts }: Status): void {
    const { repaired, total, toTake, isTaken, isFilled } = count;
    write(this.find('.block-view .here-title'), `${town}の一角`);
    write(this.find('.here-count'), `${repaired}/${total}棟`);
    write(this.find('.here-rest'), goalOf(count));
    this.find('.here-pace').hidden = pace.pace === 0;
    write(this.find('.here-pace b'), `1時間に＋${pace.pace.toFixed(1)}`);
    write(this.find('.here-pace i'), pace.rate > 1 ? `${pace.rate}倍` : '');
    const meter = this.find('.meter');
    meter.style.setProperty('--done', String(repaired / total));
    meter.style.setProperty('--goal', String((repaired + toTake) / total));
    this.find('.status').dataset.state = isFilled ? 'filled' : isTaken ? 'taken' : 'dark';
    meter.classList.toggle('is-taken', isTaken);
    this.find('.town-view tbody').innerHTML = districts.map(({ name, taken, filled, total: all }) => `<tr><th>${escape(name)}${filled > 0 ? `<small>全棟 ${filled}か所</small>` : ''}</th><td>${taken}/${all}か所</td></tr>`).join('');
    const stock = this.find('.parts');
    write(stock, `${parts}個`);
    if (this.parts !== null && parts > this.parts) pop(stock);
    this.parts = parts;
  }

  /** 仲間の数と作業力を書き直す。まだ仲間がいなければ null で、しまっておく。 */
  showCrew(crew: (Crew & { readonly wp: number }) | null): void {
    this.find('.crew').hidden = crew === null;
    if (!crew) return;
    const { mates, wp, limit, pace } = crew;
    const own = this.find('.mates');
    write(own, `${mates}体`);
    write(this.find('.wp'), String(wp));
    write(this.find('.wp-limit'), `/${limit} WP`);
    this.find('.wp-full').hidden = wp < limit;
    const speed = this.find('.wp-pace');
    write(speed, `1時間に＋${pace.toFixed(1)}`);
    if (this.pace !== null && pace > this.pace) pop(speed);
    this.pace = pace;
    this.find('.wp-meter').style.setProperty('--done', String(Math.min(1, wp / limit)));
    if (this.mates !== null && mates > this.mates) pop(own);
    this.mates = mates;
  }

  /** 鉄骨の本数と、作業所や店へ移るボタンを書き直す。作業所をまだ作れなければ null で、しまっておく。 */
  showWorks(works: Works | null): void {
    this.find('.works').hidden = works === null;
    if (!works) return;
    const { steel, room, ready, hold, workshops, shops, reach, trials } = works;
    const stock = this.find('.steel');
    write(stock, `${steel}本`);
    if (this.steel !== null && steel > this.steel) pop(stock);
    this.steel = steel;
    this.find('.to-host').hidden = room === 0;
    write(this.find('.to-host span'), `あと${room}軒`);
    const collect = this.find<HTMLButtonElement>('.collect');
    collect.hidden = hold === 0;
    collect.disabled = ready === 0;
    write(this.find('.collect span'), `${ready}/${hold}本`);
    this.find('[data-do=toWorkshop]').hidden = workshops === 0;
    this.find('.works [data-do=toShop]').hidden = shops === 0;
    write(this.find('.to-base span'), `届く距離 ${reach} m`);
    this.find('.to-trial').hidden = trials === null;
    this.find<HTMLButtonElement>('.to-trial').disabled = trials === 'none';
    if (trials === 'none') write(this.find('.to-trial span'), 'この街にはまだありません');
    else if (trials) write(this.find('.to-trial span'), `${trials.done}/${trials.total}件　上限 Lv.${trials.top}`);
  }

  /** 駅と線路の進みを書き直す。まだ見せないときは null で、しまっておく。 */
  showRailway(railway: RailwayStatus | null): void {
    this.find('.railway').hidden = railway === null;
    if (!railway) return;
    write(this.find('.railway-title'), railway.title);
    write(this.find('.railway-count'), railway.count);
    write(this.find('.railway-note'), railway.note);
    this.find<HTMLButtonElement>('.railway [data-do=toStation]').disabled = railway.isClosed === true;
    const { route } = railway;
    const html = route ? routeMap(route) : '';
    if (html !== this.routeText) this.find('.railway-route').innerHTML = this.routeText = html;
    this.find('.travel').hidden = !route?.isOpen;
  }

  /** 列車やバスに乗っている間は、操作画面をしまって、景色だけを見せる。 */
  ride(isRiding: boolean): void {
    this.root.classList.toggle('is-riding', isRiding);
    for (const part of this.root.querySelectorAll<HTMLElement>('.playing')) part.inert = isRiding;
  }

  /** 街を移る間、画面の全部を暗くする。 */
  dim(isDark: boolean): void {
    this.find('.shade').classList.toggle('is-dark', isDark);
  }

  /** 毎コマ呼ぶ。isWide は、地区の名前が見えるところまで引いているか。yaw は、向いている方角（ラジアン）。 */
  update(isWide: boolean, pixelsPerMeter: number, isFlat: boolean, yaw: number): void {
    this.find('.block-view').hidden = isWide;
    this.find('.town-view').hidden = !isWide;
    this.root.classList.toggle('is-flat', isFlat);
    this.needle.style.rotate = `${((isFlat ? 0 : -yaw) * 180) / Math.PI}deg`;
    write(this.find('.toggle-map'), isFlat ? '3Dに戻る' : '地図を広げる');
    write(this.find('.map-help'), isFlat ? HELP.flat : HELP.deep);
    const step = SCALE_STEPS.findLast((s) => s * pixelsPerMeter <= 130) ?? SCALE_STEPS[0]!;
    this.find('.scale').style.width = `${step * pixelsPerMeter}px`;
    write(this.find('.scale span'), meters(step));
  }

  /** 選んだ建物の札を出す。 */
  openCard(html: string): void {
    window.clearTimeout(this.timer);
    this.notice.hidden = true;
    this.card.hidden = false;
    this.cardRoom = 0;
    this.fillCard(html);
    // Enter で先へ進めるようにする
    this.card.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
  }

  /** 出している札の中身を、いまの数に合わせて書き直す。選んであるボタンは、選んだままにする。 */
  rewriteCard(html: string): void {
    if (this.card.hidden || html === this.cardText) return;
    const held = this.card.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.do : undefined;
    this.fillCard(html);
    if (held) this.card.querySelector<HTMLElement>(`[data-do="${held}"]`)?.focus({ preventScroll: true });
  }

  private fillCard(html: string): void {
    this.card.innerHTML = this.cardText = html;
    this.measureCard();
  }

  private measureCard(): void {
    this.cardRoom = Math.max(this.cardRoom, this.card.offsetHeight);
    this.cardSize = { width: this.card.offsetWidth, height: this.cardRoom };
    const row = this.card.querySelector<HTMLElement>('.card-ways:not(.is-quiet) button');
    this.cardAxis = row ? row.offsetTop + row.offsetHeight / 2 : this.cardRoom / 2;
  }

  closeCard(): void {
    this.card.hidden = true;
    this.covers = this.panels;
  }

  /** 札を、選んだものの横に置く。target は、画面の上での範囲。右、左、下、上の順に、収まる側を選ぶ。だめなら、左上の状況と右上の地図をよけて、その下か横へずらす。 */
  placeCard(target: Box): void {
    if (this.card.hidden) return;
    const { width, height } = this.cardSize;
    const { right: wall, bottom: floor } = this.clearing;
    const middleY = clamp((target.top + target.bottom) / 2 - this.cardAxis, EDGE, floor - EDGE - height);
    const middleX = clamp((target.left + target.right - width) / 2, EDGE, wall - EDGE - width);
    const sides = [target.right + CARD_GAP, target.left - CARD_GAP - width];
    const held = sides.map((x) => clamp(x, EDGE, wall - EDGE - width));
    const spots: Point[] = [
      ...sides.map((x) => ({ x, y: middleY })),
      { x: middleX, y: target.bottom + CARD_GAP },
      { x: middleX, y: target.top - CARD_GAP - height },
      ...[...sides, ...held].flatMap((x) => this.corners.map(({ bottom }) => ({ x, y: Math.max(middleY, bottom + EDGE) }))),
      ...this.corners.flatMap(({ left, right }) => [right + EDGE, left - EDGE - width].map((x) => ({ x, y: middleY }))),
    ];
    const boxAt = ({ x, y }: Point): Box => ({ left: x - EDGE, top: y - EDGE, right: x + width + EDGE, bottom: y + height + EDGE });
    const isFree = (spot: Point) => {
      const { left, top, right, bottom } = boxAt(spot);
      return left >= 0 && top >= 0 && right <= wall && bottom <= floor && !this.corners.some((corner) => overlaps(corner, boxAt(spot)));
    };
    const { x, y } = spots.find(isFree) ?? { x: held[0]!, y: middleY };
    this.card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.covers = [...this.panels, { left: x, top: y, right: x + width, bottom: y + height }];
  }

  /** 短い知らせを、しばらく出す。建物を選ぶと消える。 */
  showNotice(text: string, seconds = 8): void {
    window.clearTimeout(this.timer);
    this.notice.textContent = text;
    this.notice.hidden = false;
    this.timer = window.setTimeout(() => (this.notice.hidden = true), seconds * 1000);
  }

  /** 一角を取ったことを、大きな字で知らせる。操作は止めない。 */
  celebrate(title: string, text: string, seconds = 3.6): void {
    const banner = this.find('.banner');
    banner.innerHTML = `<b>${escape(title)}</b><span>${escape(text)}</span>`;
    banner.getAnimations().forEach((animation) => animation.cancel());
    banner.animate(
      [{ opacity: 0, translate: this.calm.matches ? '0 0' : '0 10px' }, { opacity: 1, translate: '0 0', offset: 0.12 }, { opacity: 1, translate: '0 0', offset: 0.82 }, { opacity: 0, translate: '0 0' }],
      { duration: seconds * 1000, easing: 'ease-out' },
    );
  }

  /** 見つかった部品とふえた作業力を、直した建物の上に浮かび上がらせる。 */
  gain(text: string, { x, y }: Point): void {
    const note = document.createElement('p');
    note.className = 'gain';
    note.textContent = text;
    note.style.left = `${x}px`;
    note.style.top = `${y}px`;
    const others = this.root.querySelectorAll<HTMLElement>('.gain');
    this.root.append(note);
    // まとめて頼んだ家並みで、同じ知らせが重なると読めないので、新しいほうだけを残す
    for (const other of others) {
      const isNear = Math.abs(other.offsetLeft - note.offsetLeft) < note.offsetWidth && Math.abs(other.offsetTop - note.offsetTop) < note.offsetHeight * 1.5;
      if (isNear && other.textContent === text) other.remove();
    }
    const up = (height: number) => `-50% ${this.calm.matches ? -22 : -height}px`;
    const rise = note.animate([{ opacity: 0, translate: up(0) }, { opacity: 1, translate: up(22), offset: 0.2 }, { opacity: 1, translate: up(34), offset: 0.7 }, { opacity: 0, translate: up(44) }], { duration: 1500 });
    rise.onfinish = () => note.remove();
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  private press(event: Event): void {
    const button = (event.target as Element).closest('button');
    const { actions } = this;
    switch (button?.dataset.do) {
      case 'start': return actions.start();
      case 'restart':
        if (isSure(button, event, 'もう一度押すと、いまの街が消えます')) actions.restart();
        return;
      case 'byHand': return actions.byHand();
      case 'atOnce': return actions.atOnce();
      case 'ask': return actions.ask();
      case 'toLamp': return actions.toLamp();
      case 'toTrial': return actions.toTrial();
      case 'plan': return actions.plan(true);
      case 'unplan': return actions.plan(false);
      case 'askAll': return actions.askAll();
      case 'host': return actions.host();
      case 'collect': return actions.collect();
      case 'unhost':
        if (isSure(button, event, 'もう一度押すと、たたみます')) actions.unhost();
        return;
      case 'make-small': return actions.make('small');
      case 'make-medium': return actions.make('medium');
      case 'make-large': return actions.make('large');
      case 'askSteel': return actions.askSteel(1);
      case 'askSteels': return actions.askSteel(Number(button.dataset.times));
      case 'raise': return actions.raise();
      case 'askRaise': return actions.askRaise();
      case 'stretch': return actions.stretch();
      case 'askStretch': return actions.askStretch();
      case 'toBase': return actions.toBase();
      case 'layTrack': return actions.layTrack();
      case 'askTrack': return actions.askTrack();
      case 'depart': return actions.depart();
      case 'travel': return actions.travel();
      case 'diary': return actions.diary();
      case 'toAround': return actions.toAround();
      case 'toBeside': return actions.toBeside();
      case 'toStation': return actions.toStation();
      case 'ride': return actions.ride(Number(button.dataset.stop));
      case 'toHost': return actions.toHost();
      case 'toWorkshop': return actions.toWorkshop();
      case 'toShop': return actions.toShop();
      case 'closeCard': return actions.closeCard();
      case 'next': return actions.next();
      case 'zoomIn': return actions.zoom(1.7);
      case 'zoomOut': return actions.zoom(1 / 1.7);
      case 'showRobot': return actions.showRobot();
      case 'showAll': return actions.showAll();
      case 'turnLeft': return actions.turn(-1);
      case 'turnRight': return actions.turn(1);
      case 'faceNorth': return actions.faceNorth();
      case 'towns': return actions.towns();
      case 'keep': return actions.keep();
      case 'credits': return actions.credits();
      case 'toggleMap': return actions.toggleMap();
      case 'toggleNames':
        button.textContent = actions.toggleNames() ? '地名を隠す' : '地名を出す';
    }
  }
}

const savedAt = (at: number) => new Date(at).toLocaleString('ja-JP', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** ふえた数を、一度大きく光らせる。 */
const pop = (element: Element) => element.animate([{ color: '#fff', transform: 'scale(1.5)' }, {}], { duration: 700, easing: 'ease-out' });

/** 同じ文字なら書き換えない。毎コマ呼んでも画面の組み直しが起きないようにする。 */
function write(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
