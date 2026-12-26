// 修理のパズルを試す画面。松江の実際の建物を、種類と大きさごとに1棟ずつ出し、直した時間と感想を残す。
// 開き方: ゲームの始まりの画面の「修理のパズルだけを試す」か、アドレスの末尾の repair.html。

import { openBuildings, type RepairBuilding } from '../core/repair/buildings.ts';
import { Job, LAYING, MAKING, PLAYED, SIZES, SIZE_RULES, kindOf, sizeOf, type Kind, type Size } from '../core/repair/job.ts';
import { canHost } from '../core/works.ts';
import { mapUrl } from '../maps-url.ts';
import { isSure } from '../ui/ask.ts';
import { FEELINGS, NO_RECORDS, clock, parseRecords, summarize, toText, type Feeling, type Records } from './records.ts';
import type { PuzzleView } from './view.ts';
import { viewFor } from './views.ts';
import { HOW, KIND_NAMES, SIZE_NAMES, areaOf, countOf, movesOf, nameOf, shapeOf } from './words.ts';

const STORE = 'okaeri.repair-trial';
/** 試しに受け取れる部品の数 */
const GIFT = 10;

const root = document.querySelector<HTMLElement>('#repair')!;
/** この画面で試せるパズル。加工のパズルは、作業所にできる建物から出す。線路の敷き直しは、建物と関わりがないので、どの建物の番号からも作る。 */
const TRIED: readonly Kind[] = [...PLAYED, MAKING, LAYING];
const USED_FOR: Partial<Record<Kind, string>> = { [MAKING]: '作業所で鉄骨を作るパズル', [LAYING]: '線路の工事のパズル' };
const comesFrom = (building: RepairBuilding, kind: Kind) => (kind === LAYING ? true : kind === MAKING ? canHost(building) : kindOf(building.id) === kind);

function load(): Records {
  try {
    return parseRecords(localStorage.getItem(STORE));
  } catch {
    return NO_RECORDS;
  }
}

function save(records: Records): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(records));
  } catch {
    // 保存できないブラウザーでも、開いている間は遊べるようにする
  }
}

/** 直している1棟。一覧へ戻っても、盤面と時間はそのまま残る。 */
interface Work {
  readonly building: RepairBuilding;
  readonly job: Job;
  seconds: number;
}

function start(buildings: readonly RepairBuilding[], attribution: string, source: string): void {
  let records = load();
  const works = new Map<string, Work>();
  const pools = new Map<string, RepairBuilding[]>(TRIED.flatMap((kind) => SIZES.map((size) => [`${kind}/${size}`, buildings.filter((b) => comesFrom(b, kind) && sizeOf(b.area) === size)] as const)));

  const update = (next: Partial<Records>) => {
    records = { ...records, ...next };
    save(records);
  };

  /** この種類と大きさで、まだ直していない最初の1棟。すべて直していたら、最初に戻る。 */
  const workFor = (kind: Kind, size: Size): Work => {
    const key = `${kind}/${size}`;
    const work = works.get(key);
    if (work && !work.job.isDone) return work;
    const pool = pools.get(key)!;
    const repaired = new Set(records.repaired.filter((r) => r.kind === kind).map(({ building }) => building));
    const building = pool.find(({ id }) => !repaired.has(id)) ?? pool[0]!;
    const fresh = { building, job: new Job(building.id, size, kind), seconds: 0 };
    works.set(key, fresh);
    return fresh;
  };

  // ---- 一覧 ----

  function showHome(focus = ''): void {
    const summary = summarize(records);
    const card = (kind: Kind, size: Size) => {
      const { building, job, seconds } = workFor(kind, size);
      const { target } = SIZE_RULES[size];
      return `
        <button type="button" class="card" data-open="${kind}/${size}">
          ${shapeOf(building)}
          <span class="card-size">${SIZE_NAMES[size]}</span>
          <b>${nameOf(building)}</b>
          <small>${areaOf(building)}　${seconds > 0 || job.paid > 0 || job.attempt > 0 ? `<em>途中 ${clock(seconds)}</em>` : `目安 ${clock(target)}`}</small>
        </button>`;
    };
    const rows = summary.filter(({ count }) => count > 0).map(({ kind, size, count, byHand, average, feelings }) => `
      <tr><th>${KIND_NAMES[kind]}</th><td>${SIZE_NAMES[size]}</td><td>${count}棟</td>
      <td>${average === null ? '—' : `${clock(average)}<small>（${byHand}棟、目安 ${clock(SIZE_RULES[size].target)}）</small>`}</td>
      ${FEELINGS.map((f) => `<td>${feelings[f] || '—'}</td>`).join('')}</tr>`);
    root.innerHTML = `
      <div class="home">
        <header>
          <div><p class="place">松江　パズルだけの練習</p><h1>修理を試す</h1></div>
          <p class="lead">実際の建物を1棟選び、手で直してください。同じ建物には、いつも同じ問題が出ます。ここで直しても、街の記録は変わりません。</p>
          <a class="back" href="./">街へ戻る</a>
        </header>
        <div class="kinds">${TRIED.map((kind) => `
          <section${USED_FOR[kind] ? ' class="making"' : ''}><h2>${KIND_NAMES[kind]}${USED_FOR[kind] ? `<small>${USED_FOR[kind]}</small>` : ''}</h2><p>${HOW[kind].goal}</p>${SIZES.map((size) => card(kind, size)).join('')}</section>`).join('')}
        </div>
        <section class="results">
          <h2>遊び比べ</h2>
          ${rows.length > 0 ? `
            <div class="scroll"><table><thead><tr><th>種類</th><th>大きさ</th><th>直した</th><th>手で直した平均</th>${FEELINGS.map((f) => `<th>${f}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>
            <p class="buttons"><button type="button" data-do="copy">結果をコピー</button><button type="button" data-do="clear">記録を消す</button><span role="status"></span></p>`
            : '<p class="empty">1棟直すと、かかった時間と感想がここに並びます。</p>'}
        </section>
        <p class="credit-line">建物の形　<a href="${source}" target="_blank" rel="noopener">${attribution}</a>　店や個人の名前は出していません。</p>
      </div>`;
    root.onclick = (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button) return;
      if (button.dataset.open) {
        const [kind, size] = button.dataset.open.split('/') as [Kind, Size];
        showWork(kind, size);
      } else if (button.dataset.do === 'copy') {
        const say = (text: string) => (root.querySelector('.results [role=status]')!.textContent = text);
        navigator.clipboard.writeText(toText(records)).then(() => say('コピーしました'), () => say('コピーできませんでした'));
      } else if (button.dataset.do === 'clear') {
        if (!isSure(button, event, 'もう一度押すと消えます')) return;
        update({ repaired: [] });
        showHome();
      }
    };
    root.querySelector<HTMLElement>(`[data-open="${focus}"]`)?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }

  // ---- 修理 ----

  function showWork(kind: Kind, size: Size): void {
    const work = workFor(kind, size);
    const { building, job } = work;
    const rule = SIZE_RULES[size];
    const isMaking = kind === MAKING;
    root.innerHTML = `
      <div class="work">
        <aside>
          <button type="button" class="to-home" data-do="home">一覧へ</button>
          <div class="site">${shapeOf(building)}<div><h1>${nameOf(building)}</h1><p>${SIZE_NAMES[size]}　${areaOf(building)}</p></div></div>
          <h2>${KIND_NAMES[kind]}</h2>
          <p class="goal">${HOW[kind].goal}<small>${HOW[kind].keys}</small></p>
          <p class="count"><b></b><span class="time"></span></p>
          <div class="help">
              <p class="stock-line">手持ちの部品 <b></b><button type="button" data-do="gift" title="試作用に、部品を${GIFT}個もらいます">試しに＋${GIFT}</button></p>
              <button type="button" data-do="ease"></button><small>${HOW[kind].eased}</small>
              ${isMaking ? '' : '<button type="button" data-do="finish"></button><small>パズルなしで直ります。</small>'}
            <button type="button" data-do="change">別の問題にする<span>無料</span></button><small class="reward">${isMaking ? '楽にしても、できる鉄骨は変わりません。' : ''}</small>
          </div>
          <div class="done" hidden></div>
        </aside>
        <div class="bench"></div>
        ${movesOf(job.puzzle)}
        <p class="hint" role="status"></p>
      </div>`;
    const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
    const screen = find('.work');
    const bench = find('.bench');
    /** 部品で取り除く部材を選んでいるところか */
    let isChoosing = false;
    let view: PuzzleView;
    let isOver = false;

    const say = (text: string) => (find('.hint').textContent = text);

    const spend = (used: number) => {
      if (used > 0) update({ parts: records.parts - used });
    };
    const choose = (id: number) => {
      if (!isChoosing) return false;
      isChoosing = false;
      spend(job.ease(records.parts, id));
      changed();
      return true;
    };

    const refresh = () => {
      view.refresh();
      find('.count b').textContent = countOf(job.puzzle);
      find('.stock-line b').textContent = `${records.parts}個`;
      const ease = find<HTMLButtonElement>('[data-do=ease]');
      ease.innerHTML = isChoosing ? '選ぶのをやめる' : '楽にする<span>部品1個</span>';
      ease.disabled = records.parts < 1;
      if (isMaking) return;
      const finish = find<HTMLButtonElement>('[data-do=finish]');
      finish.innerHTML = `すぐ直す<span>部品${job.price}個</span>`;
      finish.disabled = records.parts < job.price;
      find('.reward').textContent = job.reward > 0 ? `部品を使わずに直しきると、部品が${job.reward}個見つかります。` : '部品を使ったので、直しても部品は見つかりません。';
      screen.classList.toggle('is-choosing', isChoosing);
    };

    const changed = () => {
      if (isOver) return;
      if (!isChoosing) say('');
      refresh();
      if (job.isDone) end();
    };

    const place = () => {
      view = viewFor(job.puzzle, changed, choose);
      bench.replaceChildren(view.root);
    };

    // 画面を見ている間だけ、時間を数える
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      if (!document.hidden && !isOver) work.seconds += (now - last) / 1000;
      last = now;
      find('.time').textContent = clock(Math.floor(work.seconds));
    };
    const timer = setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    const leave = () => {
      if (!isOver) tick();
      view.cancel();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      removeEventListener('keydown', press);
    };

    const end = () => {
      tick();
      isOver = true;
      const { paid, attempt } = job;
      const reward = isMaking ? 0 : job.reward;
      const repaired = { building: building.id, kind, size, seconds: Math.round(work.seconds * 10) / 10, paid, changes: attempt, feeling: null };
      update({ parts: records.parts + reward, repaired: [...records.repaired, repaired] });
      screen.classList.add('is-done');
      find('.help').hidden = true;
      const done = find('.done');
      done.hidden = false;
      done.innerHTML = `
        <h2>${isMaking ? '鉄骨が組み上がりました' : '明かりが戻りました'}</h2>
        <p>${paid === 0 ? `手で${isMaking ? '組みました' : '直しました'}。${clock(work.seconds)}（目安 ${clock(rule.target)}）` : `部品を${paid}個使って${isMaking ? '組みました' : '直しました'}。`}</p>
        ${isMaking ? '' : `<p>${reward > 0 ? `<b>使える部品が${reward}個見つかりました。</b>` : ''}手持ちは${records.parts}個です。</p>`}
        <p class="ask">このパズルはどうでしたか</p>
        <p class="feelings">${FEELINGS.map((f) => `<button type="button" data-feeling="${f}" aria-pressed="false">${f}</button>`).join('')}</p>
        <button type="button" class="primary" data-do="next">${isMaking ? '次の鉄骨を組む' : '次の建物を直す'}</button>`;
      find<HTMLButtonElement>('[data-do=next]').focus({ preventScroll: true });
    };

    const feel = (feeling: Feeling) => {
      update({ repaired: records.repaired.map((r, i) => (i === records.repaired.length - 1 ? { ...r, feeling } : r)) });
      for (const button of root.querySelectorAll<HTMLElement>('[data-feeling]')) button.setAttribute('aria-pressed', String(button.dataset.feeling === feeling));
    };

    const actions: Readonly<Record<string, () => void>> = {
      home: () => {
        leave();
        showHome(`${kind}/${size}`);
      },
      next: () => {
        leave();
        showWork(kind, size);
      },
      gift: () => {
        update({ parts: records.parts + GIFT });
        refresh();
      },
      ease: () => {
        view.cancel();
        if (kind === 'rubble') {
          isChoosing = !isChoosing;
          say(isChoosing ? '取り除く部材を1本選んでください。' : '');
          refresh();
          return;
        }
        spend(job.ease(records.parts));
        changed();
      },
      finish: () => {
        view.cancel();
        isChoosing = false;
        spend(job.finish(records.parts));
        changed();
      },
      change: () => {
        isChoosing = false;
        job.change();
        work.seconds = 0;
        place();
        changed();
        say('同じ種類、同じ大きさの、別の問題に替えました。');
      },
    };

    const press = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey && view.press?.(event.key)) return;
      if (event.key !== 'Escape') return;
      if (isChoosing) actions.ease!();
      else if (!view.cancel()) actions.home!();
    };
    addEventListener('keydown', press);
    root.onclick = (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (button?.dataset.feeling) feel(button.dataset.feeling as Feeling);
      else if (button?.dataset.do) actions[button.dataset.do]!();
    };

    place();
    refresh();
    tick();
    scrollTo(0, 0);
  }

  showHome();
}

fetch(mapUrl('matsue-buildings.json'))
  .then((response) => {
    if (!response.ok) throw new Error(`建物のファイルを読み込めませんでした（${response.status}）`);
    return response.json();
  })
  .then((file) => {
    const { buildings, attribution, source } = openBuildings(file);
    start(buildings, attribution, source);
  })
  .catch((error: unknown) => {
    console.error(error);
    root.innerHTML = '<p class="failure">修理の画面を開けませんでした。ページを読み込み直してください。</p>';
  });
