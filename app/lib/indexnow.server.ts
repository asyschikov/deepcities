/**
 * IndexNow: tells Bing (and Yandex, Seznam, Naver) which pages changed, so
 * they recrawl within minutes instead of whenever. Google doesn't take part.
 * The key is public by design: it is served as `/<key>.txt` from `public/`,
 * which proves the site sent the list.
 */
import type { Database } from "./db";
import type { ServerEnv } from "./server-env";
import { sitemapEntries } from "./sitemap.server";

export const INDEXNOW_KEY = "e28cfdf91e275695696f46681c2b8055";

const ENDPOINT = "https://api.indexnow.org/indexnow";
/** IndexNow takes at most this many URLs per request. */
const BATCH = 10_000;

/** Sitemap pages changed since `since`, as absolute URLs. */
export const changedUrls = (
  entries: { path: string; lastmod?: Date }[],
  origin: string,
  since: Date,
): string[] =>
  entries
    .filter((e) => e.lastmod !== undefined && e.lastmod >= since)
    .map((e) => `${origin}${e.path}`);

/** Sends IndexNow the given URLs; returns how many were accepted. */
export const submitUrls = async (
  origin: string,
  urls: string[],
): Promise<number> => {
  const host = new URL(origin).host;
  const batches = Array.from(
    { length: Math.ceil(urls.length / BATCH) },
    (_, i) => urls.slice(i * BATCH, (i + 1) * BATCH),
  );
  const sent = await Promise.all(
    batches.map(async (urlList) => {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          host,
          key: INDEXNOW_KEY,
          keyLocation: `${origin}/${INDEXNOW_KEY}.txt`,
          urlList,
        }),
      });
      if (!res.ok) console.error("IndexNow", res.status, await res.text());
      return res.ok ? urlList.length : 0;
    }),
  );
  return sent.reduce((a, b) => a + b, 0);
};

/**
 * The nightly run: pages changed in the last day (with an hour's overlap,
 * so a late cron misses nothing). Only from the real site, never from dev.
 */
export const scheduledIndexNow = async (env: ServerEnv, db: Database) => {
  if (env.SITE_ORIGIN !== "https://deepcities.org") return;
  const since = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const urls = changedUrls(await sitemapEntries(db), env.SITE_ORIGIN, since);
  if (urls.length > 0) await submitUrls(env.SITE_ORIGIN, urls);
};
