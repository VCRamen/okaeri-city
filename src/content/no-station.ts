// 駅の時計や線路のない街で、駅のことを尋ねられたときに返す、空の駅。駅に関わる操作は画面に出ないので、ふだんは使われない。

import type { StationInfo } from './plan.ts';

export const NO_STATION: StationInfo = {
  name: '駅', building: '', line: '', sections: [], town: '', to: 'ほか', lat: 0, lon: 0,
  board: { line: '', stops: [] }, diary: { title: '', lines: [] }, platform: '',
};
