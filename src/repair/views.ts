// パズルの種類に合った画面を選ぶ。

import type { Puzzle } from '../core/repair/job.ts';
import { boardsView } from './boards-view.ts';
import { framesView } from './frames-view.ts';
import { leaksView } from './leaks-view.ts';
import { linksView } from './links-view.ts';
import { panelsView } from './panels-view.ts';
import { railsView } from './rails-view.ts';
import { rubbleView } from './rubble-view.ts';
import type { PuzzleView } from './view.ts';
import { wiringView } from './wiring-view.ts';

/** choose は、がれきの撤去で、部品を使って取り除く部材を選んだときに呼ぶ。ほかの種類では使わない。 */
export function viewFor(puzzle: Puzzle, changed: () => void, choose: (id: number) => boolean = () => false): PuzzleView {
  if (puzzle.kind === 'rubble') return rubbleView(puzzle, changed, choose);
  if (puzzle.kind === 'wiring') return wiringView(puzzle, changed);
  if (puzzle.kind === 'leaks') return leaksView(puzzle, changed);
  if (puzzle.kind === 'links') return linksView(puzzle, changed);
  if (puzzle.kind === 'panels') return panelsView(puzzle, changed);
  if (puzzle.kind === 'frames') return framesView(puzzle, changed);
  if (puzzle.kind === 'rails') return railsView(puzzle, changed);
  return boardsView(puzzle, changed);
}
