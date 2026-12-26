// Overpass API への頼み方。公開サーバーは軽い利用が前提なので、必要な分だけを、サーバーごとに1件ずつ頼む。

export const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

export interface OverpassResult {
  osm3s: { timestamp_osm_base: string };
  elements: { type: string; id: number }[];
  remark?: string;
}

export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** 受け取りの途中で化けた文字。元の文字には戻せない。 */
export const isGarbled = (text: string) => text.includes('\ufffd');

/** isStrict なら、文字化けした答えを受け取らない。 */
export async function ask(server: string, query: string, isStrict = true): Promise<OverpassResult> {
  const response = await fetch(server, {
    method: 'POST',
    headers: { 'User-Agent': 'map-survey-script/1.0' },
    // 使うメモリーの上限を小さく申告すると、混んでいるときも受け付けられやすい
    body: new URLSearchParams({ data: `[out:json][timeout:20][maxsize:67108864];${query}` }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (isStrict && isGarbled(text)) throw new Error('文字化けがありました');
  const result = JSON.parse(text) as OverpassResult;
  if (result.remark) throw new Error(result.remark);
  return result;
}

/** 断られたら、もう一方のサーバーにも頼みながら、答えが返るまで繰り返す。 */
export async function askUntil(query: string, attempts = 8): Promise<OverpassResult> {
  for (let i = 0; ; i++) {
    const server = SERVERS[i % SERVERS.length]!;
    try {
      return await ask(server, query);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ${new URL(server).host} ${reason}（${i + 1}回目）`);
      if (i + 1 >= attempts) throw new Error('地図データのサーバーが混んでいます。時間をおいて、もう一度実行してください。');
      await sleep(3000 + i * 1000);
    }
  }
}
