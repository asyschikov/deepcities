/**
 * `pnpm backup export`: the pulled database as a folder of YAML files, one
 * per map, place, route and document, to read, grep and diff.
 *
 *   maps/<slug>/map.yaml              the map's settings
 *   maps/<slug>/places/<area>/….yaml  the places the map owns, by borough
 *   maps/<slug>/places.yaml           (view maps) the places picked onto it
 *   maps/<slug>/routes/….yaml
 *   maps/<slug>/documents/….yaml
 *
 * Archived things go in an `archived/` folder beside the live ones. The
 * shape follows the import drafts (`nl:` beside the English fields). Left
 * out: accounts, tokens, edit history and the drawn lines of routes; the
 * SQL dump stays the full copy.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { stringify } from "yaml";

/** Marks a folder as ours to wipe and rewrite. */
const MARKER = ".deepcities-export";
const ID_CHARS = 6;
const SLUG_MAX = 60;

type Row = Record<string, unknown>;
type Tree = Record<string, unknown>;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

const parsed = (v: unknown): unknown => {
  if (typeof v !== "string" || v === "") return null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

const record = (v: unknown): Tree =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Tree) : {};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const isEmpty = (v: unknown) =>
  v === null ||
  v === undefined ||
  v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/** Drop empty values, so files show only what is filled in. */
const compact = (tree: Tree): Tree =>
  Object.fromEntries(Object.entries(tree).filter(([, v]) => !isEmpty(v)));

const day = (seconds: unknown) =>
  typeof seconds === "number"
    ? new Date(seconds * 1000).toISOString().slice(0, 10)
    : null;

export const slugify = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "") || "untitled";

/** `<title>-<end of id>.yaml`: readable, and unique among same-named things. */
const fileName = (row: Row) =>
  `${slugify(text(row.title))}-${text(row.id).slice(-ID_CHARS)}.yaml`;

const write = (file: string, tree: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, stringify(tree, { lineWidth: 0 }));
};

/** Wipe and recreate `dir`, but only a folder this script made (or an empty one). */
const freshDir = (dir: string) => {
  if (existsSync(dir)) {
    const ours = existsSync(join(dir, MARKER));
    if (!ours && readdirSync(dir).length > 0)
      throw new Error(
        `${dir} has other files in it: give an empty folder or one made by this export`,
      );
    rmSync(dir, { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, MARKER),
    "Written by `pnpm backup export`; wiped and rewritten on every run.\n",
  );
};

export const exportYaml = (sqliteFile: string, outDir: string) => {
  const db = new DatabaseSync(sqliteFile, { readOnly: true });
  const all = (sql: string): Row[] => db.prepare(sql).all() as Row[];

  const maps = all("select * from collection order by slug");
  const places = all("select * from place order by title, id");
  const routes = all("select * from route order by title, id");
  const documents = all("select * from document order by title, id");
  const photos = all("select * from photo");
  const picks = all("select * from collection_place");
  const overrides = all("select * from place_override");
  const attachments = all(
    "select * from document_attachment order by document_id, position",
  );
  db.close();

  const slugOf = new Map(maps.map((m) => [text(m.id), text(m.slug)]));
  const mapSlug = (id: unknown) => slugOf.get(text(id)) ?? text(id);
  const titleOf = new Map(
    [...maps, ...places, ...routes].map((r) => [text(r.id), text(r.title)]),
  );
  const photoOf = new Map(photos.map((p) => [text(p.id), p]));

  const photoList = (ids: unknown) =>
    list(parsed(ids)).map((id) => {
      const p = photoOf.get(text(id));
      return compact({
        id,
        credit: p?.credit,
        license: p?.license,
        source: p?.source_url,
      });
    });

  /** `translations` JSON as `nl: {…}` keys beside the English fields. */
  const languages = (v: unknown): Tree =>
    Object.fromEntries(
      Object.entries(record(typeof v === "string" ? parsed(v) : v))
        .map(([lang, fields]) => [lang, compact(record(fields))] as const)
        .filter(([, fields]) => !isEmpty(fields)),
    );

  /** What other maps show a place, with what they change about it. */
  const onMaps = (placeId: string): Tree => {
    const picked = picks
      .filter((p) => p.place_id === placeId)
      .map((p) => [mapSlug(p.collection_id), {}] as const);
    const changed = overrides
      .filter((o) => o.place_id === placeId)
      .map(
        (o) =>
          [
            mapSlug(o.collection_id),
            compact({
              category: o.category,
              attributes: parsed(o.attributes),
              ...languages(o.translations),
            }),
          ] as const,
      );
    return Object.fromEntries([...picked, ...changed]);
  };

  const placeTree = (p: Row): Tree => ({
    ...compact({
      id: p.id,
      title: p.title,
      summary: p.summary,
      body: p.body,
      category: p.category,
      status: p.status,
      detail: p.detail,
      parent: p.parent_id
        ? { id: p.parent_id, title: titleOf.get(text(p.parent_id)) }
        : null,
      lat: p.lat,
      lng: p.lng,
      address: p.address,
      municipality: p.municipality,
      borough: p.borough,
      neighbourhood: p.neighbourhood,
      sub_neighbourhood: p.sub_neighbourhood,
      links: parsed(p.links),
      attributes: parsed(p.attributes),
      photos: photoList(p.photo_ids),
      on_maps: onMaps(text(p.id)),
      revision: p.revision,
      updated: day(p.updated_at),
    }),
    ...languages(p.translations),
  });

  const routeTree = (r: Row): Tree => ({
    ...compact({
      id: r.id,
      title: r.title,
      summary: r.summary,
      body: r.body,
      status: r.status,
      mode: r.mode,
      loop: Boolean(r.loop),
      photos: photoList(r.photo_ids),
      stops: list(parsed(r.stops)).map((stop) => {
        const s = record(stop);
        return {
          ...compact({
            name: s.name,
            place: s.placeId,
            lat: s.lat,
            lng: s.lng,
            narration: s.narration,
          }),
          ...languages(s.translations),
        };
      }),
      directions: list(parsed(r.legs))
        .map((leg) => text(record(leg).directions))
        .filter((d) => d !== ""),
      revision: r.revision,
      updated: day(r.updated_at),
    }),
    ...languages(r.translations),
  });

  const documentTree = (d: Row): Tree => ({
    ...compact({
      id: d.id,
      title: d.title,
      kind: d.kind,
      summary: d.summary,
      body: d.body,
      status: d.status,
      photos: photoList(d.photo_ids),
      attached: attachments
        .filter((a) => a.document_id === d.id)
        .map((a) =>
          compact({
            type: a.subject_type,
            id: a.subject_id,
            title: titleOf.get(text(a.subject_id)),
          }),
        ),
      revision: d.revision,
      updated: day(d.updated_at),
    }),
    ...languages(d.translations),
  });

  const mapTree = (m: Row): Tree => ({
    ...compact({
      id: m.id,
      slug: m.slug,
      title: m.title,
      tagline: m.tagline,
      description: m.description,
      city: m.city,
      city_default: Boolean(m.city_default),
      center: { lat: m.center_lat, lng: m.center_lng, zoom: m.zoom },
      language: m.language,
      languages: parsed(m.languages),
      contribution_policy: m.contribution_policy,
      cover_photo: m.cover_photo_id,
      view: parsed(m.view),
      categories: parsed(m.categories),
      fields: parsed(m.fields),
    }),
    ...languages(m.translations),
  });

  /** `archived/` beside the live files, for anything not published. */
  const shelf = (row: Row) => (row.status === "published" ? "" : "archived");
  const area = (p: Row) =>
    slugify(text(p.borough) || text(p.municipality) || "unknown");
  const placePath = (p: Row) =>
    join(
      "maps",
      mapSlug(p.collection_id),
      "places",
      shelf(p),
      area(p),
      fileName(p),
    );

  freshDir(outDir);
  for (const m of maps)
    write(join(outDir, "maps", text(m.slug), "map.yaml"), mapTree(m));
  for (const p of places) write(join(outDir, placePath(p)), placeTree(p));
  for (const r of routes)
    write(
      join(
        outDir,
        "maps",
        mapSlug(r.collection_id),
        "routes",
        shelf(r),
        fileName(r),
      ),
      routeTree(r),
    );
  for (const d of documents)
    write(
      join(
        outDir,
        "maps",
        mapSlug(d.collection_id),
        "documents",
        shelf(d),
        fileName(d),
      ),
      documentTree(d),
    );

  // View maps own no places: list the ones picked onto them, with the file.
  const placeOf = new Map(places.map((p) => [text(p.id), p]));
  for (const m of maps) {
    const picked = picks
      .filter((p) => p.collection_id === m.id)
      .flatMap((p) => {
        const place = placeOf.get(text(p.place_id));
        return place
          ? [{ id: place.id, title: place.title, file: placePath(place) }]
          : [];
      })
      .sort((a, b) => text(a.title).localeCompare(text(b.title)));
    if (picked.length > 0)
      write(join(outDir, "maps", text(m.slug), "places.yaml"), picked);
  }

  return {
    dir: outDir,
    maps: maps.length,
    places: places.length,
    routes: routes.length,
    documents: documents.length,
  };
};
