import { useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  notFound,
  Outlet,
  retainSearchParams,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { TRPCError } from "@trpc/server";
import { List, Map as MapIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AreaLayerSwitcher } from "~/components/AreaLayerSwitcher";
import { ClusterSwitcher } from "~/components/ClusterSwitcher";
import { ContentLangSwitcher } from "~/components/ContentLangSwitcher";
import { LocateButton } from "~/components/LocateButton";
import { type LngLat, type MapArea, MapView } from "~/components/MapView";
import { PinSizeSwitcher } from "~/components/PinSizeSwitcher";
import { Button } from "~/components/ui/button";
import { areaColor, labelPoint } from "~/lib/areas";
import { categoryIconSvg } from "~/lib/category-icons";
import { mapPath } from "~/lib/cities";
import {
  type AreaLevel,
  type ContentLang,
  DEFAULT_PIN_SIZE,
  type PinSize,
} from "~/lib/constants";
import { localize, localizeCollection, mapLanguages } from "~/lib/content-lang";
import {
  currentFieldFilters,
  filterFields,
  matchesFieldFilters,
  nextFieldFilterParam,
} from "~/lib/field-filters";
import { useGeolocation } from "~/lib/geolocation";
import {
  type MapOverlay,
  MapPageContext,
  type MapPageState,
  type SidebarTab,
} from "~/lib/map-page";
import {
  formatMapView,
  MAP_RETAINED_PARAMS,
  type MapSearch,
  mapSearchSchema,
  parseMapView,
} from "~/lib/map-search";
import { useIsPeerOf } from "~/lib/nav-history";
import { seoMeta, withCity } from "~/lib/seo";
import { compareTitles } from "~/lib/title-sort";
import { useViewer } from "~/lib/use-viewer";
import { cn } from "~/lib/utils";
import { createCaller } from "~/trpc/caller";
import { useTRPC } from "~/trpc/client";

const loadMap = createServerFn({ method: "GET" })
  .validator(
    (p: {
      city: string;
      slug: string;
      lang?: ContentLang;
      withPlaces: boolean;
    }) => p,
  )
  .handler(async ({ data: { city, slug, lang, withPlaces } }) => {
    const caller = await createCaller();
    try {
      const view = await caller.collection.bySlug({ city, slug });
      const places = withPlaces
        ? await caller.place.list({
            collectionId: view.collection.id,
            forMap: { lang },
          })
        : null;
      return { view, places };
    } catch (err) {
      if (err instanceof TRPCError && err.code === "NOT_FOUND") return null;
      throw err;
    }
  });

const FALLBACK_CATEGORY = { label: "", color: "#57534e" };
const NO_PLACES: never[] = [];

const MapLayout = () => {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const navigate = useNavigate();
  const { city, slug } = Route.useParams();
  const initial = Route.useLoaderData();
  const { placeId } = useParams({ strict: false });
  const urlSearch = Route.useSearch();

  const { data: rawView } = useQuery({
    ...trpc.collection.bySlug.queryOptions({ slug }),
    initialData: initial.view,
  });
  // The slim list (see `forMap`): texts in the shown language only, so a
  // language switch reloads it (the loader depends on `lang`).
  const { data: fetchedPlaces } = useQuery({
    ...trpc.place.list.queryOptions({
      collectionId: rawView.collection.id,
      forMap: { lang: urlSearch.lang },
    }),
    initialData: initial.places ?? undefined,
  });
  // A place's map view is served without the list (see the loader): the
  // pins arrive a moment after the page opens.
  const rawPlaces = fetchedPlaces ?? NO_PLACES;

  // Content language: the map's own unless the reader picked another it offers.
  const baseLang = rawView.collection.language;
  const languages = mapLanguages(rawView.collection);
  const lang: ContentLang =
    urlSearch.lang && languages.includes(urlSearch.lang)
      ? urlSearch.lang
      : baseLang;
  const translateTo = lang === baseLang ? null : lang;
  const setLang = useCallback(
    (l: ContentLang) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          lang: l === baseLang ? undefined : l,
        }),
        replace: true,
      }),
    [navigate, baseLang],
  );
  const view = useMemo(
    () => ({
      ...rawView,
      collection: localizeCollection(rawView.collection, translateTo),
    }),
    [rawView, translateTo],
  );
  const places = useMemo(
    () =>
      rawPlaces
        .map((p) => localize(p, translateTo))
        .sort((a, b) =>
          compareTitles(a.title, b.title, translateTo ?? baseLang),
        ),
    [rawPlaces, translateTo, baseLang],
  );

  // View state lives in the URL (replaced, not pushed), so a refresh or a
  // shared link lands in the same place. See `mapSearchSchema`.
  const patchSearch = useCallback(
    (patch: Partial<MapSearch>) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
        // Keep the entry's state (whether the phone showed map or list).
        state: true,
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );
  const category = urlSearch.cat ?? null;
  const setCategory = useCallback(
    (c: string | null) => patchSearch({ cat: c ?? undefined }),
    [patchSearch],
  );
  // The map's default chips unless the URL chose otherwise.
  const fieldFilters = useMemo(
    () => currentFieldFilters(rawView.collection.fields, urlSearch.f),
    [rawView.collection.fields, urlSearch.f],
  );
  const setFieldFilter = useCallback(
    (key: string, values: string[]) =>
      patchSearch({
        f: nextFieldFilterParam(
          rawView.collection.fields,
          urlSearch.f,
          key,
          values,
        ),
      }),
    [rawView.collection.fields, urlSearch.f, patchSearch],
  );
  // The search box updates at typing speed; the URL follows shortly after.
  const urlQ = urlSearch.q ?? "";
  const [search, setSearch] = useState(urlQ);
  const lastQ = useRef(urlQ);
  useEffect(() => {
    // Back/forward or a link changed the URL: show it.
    if (urlQ !== lastQ.current) {
      lastQ.current = urlQ;
      setSearch(urlQ);
    }
  }, [urlQ]);
  useEffect(() => {
    if (search === lastQ.current) return;
    const id = setTimeout(() => {
      lastQ.current = search;
      patchSearch({ q: search.trim() ? search : undefined });
    }, 300);
    return () => clearTimeout(id);
  }, [search, patchSearch]);
  const [draft, setDraft] = useState<LngLat | null>(null);
  const [picking, setPicking] = useState(false);
  const [focus, setFocus] = useState<LngLat | null>(null);
  const [overlay, setOverlay] = useState<MapOverlay | null>(null);
  const tab: SidebarTab = urlSearch.tab ?? "places";
  const setTab = useCallback(
    (next: SidebarTab) => {
      if (next !== tab)
        patchSearch({ tab: next === "places" ? undefined : next });
    },
    [tab, patchSearch],
  );
  // The map's position, as `?map=zoom/lat/lng`.
  const [initialView] = useState(() => parseMapView(urlSearch.map));
  const lastView = useRef(urlSearch.map);
  const onViewChange = useCallback(
    (v: { lat: number; lng: number; zoom: number }) => {
      const next = formatMapView(v);
      if (next === lastView.current) return;
      lastView.current = next;
      patchSearch({ map: next });
    },
    [patchSearch],
  );
  const [hoverPlaceId, setHoverPlaceId] = useState<string | null>(null);
  const isPeerOf = useIsPeerOf();
  // Phones: the map fills the screen and the panel opens over it. Opening a
  // place, route or form shows the panel. The map's own page remembers in
  // its history entry (not the URL: layout only, and meaningless on
  // desktop) whether it showed the map or the list, so Back from a place
  // returns to whichever it was.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const onMapHome = pathname.replace(/\/$/, "") === `/${city}/${slug}`;
  const savedPanel = useRouterState({
    select: (s) => s.location.state.mapPanel,
  });
  const entryIndex = useRouterState({
    select: (s) => s.location.state.__TSR_index,
  });
  const [panelOpen, setPanelOpen] = useState(!onMapHome);
  const seen = useRef({ pathname, entryIndex });
  useEffect(() => {
    const newPage = pathname !== seen.current.pathname;
    // A push or Back/Forward; replacing the entry (search params) keeps it.
    const newEntry = entryIndex !== seen.current.entryIndex;
    seen.current = { pathname, entryIndex };
    if (!onMapHome) {
      if (newPage) setPanelOpen(true);
      return;
    }
    if (newEntry && savedPanel !== undefined) {
      setPanelOpen(savedPanel);
      return;
    }
    if (savedPanel !== panelOpen)
      navigate({
        to: ".",
        search: true,
        state: (prev) => ({ ...prev, mapPanel: panelOpen }),
        replace: true,
        resetScroll: false,
      });
  }, [pathname, entryIndex, onMapHome, savedPanel, panelOpen, navigate]);

  // Places the reader has checked in to (ticked on the map and in lists).
  const viewer = useViewer();
  const { data: visitedList } = useQuery({
    ...trpc.checkin.visited.queryOptions({
      collectionId: rawView.collection.id,
    }),
    enabled: viewer !== null,
  });
  const visitedIds = useMemo(() => new Set(visitedList ?? []), [visitedList]);

  // The reader's position, shared by the map, the list and route following.
  const geo = useGeolocation();
  const [following, setFollowing] = useState(false);
  const stopFollowing = useCallback(() => setFollowing(false), []);
  const showMap = useCallback(() => setPanelOpen(false), []);
  useEffect(() => {
    if (geo.status === "denied") toast.error(t("geo_denied_help"));
    else if (geo.status === "unavailable") toast.error(t("geo_unavailable"));
    if (geo.status !== "on" && geo.status !== "locating") setFollowing(false);
  }, [geo.status, t]);
  const onLocate = () => {
    if (geo.status === "on" && following) {
      geo.stop();
      return;
    }
    if (geo.status !== "on") geo.start();
    setFollowing(true);
  };

  // Place pin size (`?pins=large|small`; medium when absent).
  const pinSize: PinSize = urlSearch.pins ?? DEFAULT_PIN_SIZE;
  // Category icons on large pins only (too small to read on the others).
  const showIcons = pinSize === "large";
  const setPinSize = useCallback(
    (size: PinSize) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          pins: size === "medium" ? undefined : size,
        }),
        replace: true,
      }),
    [navigate],
  );

  // Nearby pins grouped into clusters (`?cluster=true`).
  const clusterPins = urlSearch.cluster === true;
  const setClusterPins = useCallback(
    (on: boolean) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          cluster: on || undefined,
        }),
        replace: true,
      }),
    [navigate],
  );

  // Official area boundaries (`?areas=borough`): a display layer only.
  const { data: areaLevels = [] } = useQuery(
    trpc.area.levels.queryOptions({ city: rawView.collection.city }),
  );
  const areaLevel =
    urlSearch.areas && areaLevels.includes(urlSearch.areas)
      ? urlSearch.areas
      : null;
  const setAreaLevel = useCallback(
    (level: AreaLevel | null) =>
      navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          areas: level ?? undefined,
        }),
        replace: true,
      }),
    [navigate],
  );
  const { data: areaLayer } = useQuery({
    ...trpc.area.layer.queryOptions({
      city: rawView.collection.city,
      level: areaLevel ?? "borough",
    }),
    enabled: areaLevel !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const mapAreas = useMemo<MapArea[]>(
    () =>
      areaLevel && areaLayer
        ? areaLayer.flatMap((a) =>
            a.geometry
              ? [
                  {
                    id: a.id,
                    name: a.name,
                    color: areaColor(a.level, a.code),
                    geometry: a.geometry,
                    label: labelPoint(a.geometry),
                  },
                ]
              : [],
          )
        : [],
    [areaLevel, areaLayer],
  );

  const categoryOf = useCallback(
    (key: string) => {
      const found = view.collection.categories.find((c) => c.key === key);
      return found
        ? { label: found.label, color: found.color }
        : FALLBACK_CATEGORY;
    },
    [view.collection.categories],
  );

  const noPhoto = urlSearch.nophoto ?? false;
  const visiblePlaces = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (p: { title: string; summary: string }) =>
      p.title.toLowerCase().includes(q) || p.summary.toLowerCase().includes(q);
    // Search both the shown language and the original (`places` is sorted,
    // so the original is looked up by id, not by index).
    const rawById = new Map(rawPlaces.map((p) => [p.id, p]));
    return places.filter(
      (p) =>
        (!category || p.category === category) &&
        matchesFieldFilters(p.attributes, fieldFilters) &&
        (!noPhoto || !p.coverPhotoId) &&
        (!q || matches(p) || matches(rawById.get(p.id) ?? p)),
    );
  }, [places, rawPlaces, category, fieldFilters, noPhoto, search]);

  const visibleIds = useMemo(
    () => new Set(visiblePlaces.map((p) => p.id)),
    [visiblePlaces],
  );
  const highlighted = useMemo(
    () => new Set(overlay?.highlightPlaceIds ?? []),
    [overlay?.highlightPlaceIds],
  );
  const hidden = useMemo(
    () => new Set(overlay?.hidePlaceIds ?? []),
    [overlay?.hidePlaceIds],
  );
  const markers = useMemo(
    () =>
      places
        .filter((p) => !hidden.has(p.id))
        .map((p) => ({
          id: p.id,
          lat: p.lat,
          lng: p.lng,
          title: p.title,
          color: categoryOf(p.category).color,
          icon: showIcons ? categoryIconSvg(p.category) : undefined,
          visited: visitedIds.has(p.id),
          dimmed:
            !visibleIds.has(p.id) ||
            picking ||
            (Boolean(overlay?.dimPlaces) && !highlighted.has(p.id)),
        })),
    [
      places,
      visibleIds,
      categoryOf,
      picking,
      overlay?.dimPlaces,
      highlighted,
      hidden,
      visitedIds,
      showIcons,
    ],
  );

  const clearFilters = useCallback(() => {
    // A field with a map default needs an explicit empty choice to show all.
    const all = Object.fromEntries(
      filterFields(rawView.collection.fields)
        .filter((f) => (f.filterDefault?.length ?? 0) > 0)
        .map((f) => [f.key, [] as string[]]),
    );
    setSearch("");
    patchSearch({
      cat: undefined,
      f: Object.keys(all).length > 0 ? all : undefined,
      nophoto: undefined,
    });
  }, [rawView.collection.fields, patchSearch]);

  const state: MapPageState = {
    view,
    places,
    visiblePlaces,
    category,
    setCategory,
    fieldFilters,
    setFieldFilter,
    clearFilters,
    search,
    setSearch,
    draft,
    setDraft,
    picking,
    setPicking,
    focusOn: setFocus,
    categoryOf,
    overlay,
    setOverlay,
    tab,
    setTab,
    lang,
    baseLang,
    translateTo,
    languages,
    setLang,
    hoverPlaceId,
    setHoverPlaceId,
    geo,
    following,
    setFollowing,
    showMap,
    visitedIds,
  };

  return (
    <MapPageContext.Provider value={state}>
      <div className="relative flex h-[calc(100dvh-3.5rem)] overflow-hidden">
        {/* Its own scroller: restored on Back, reset on new pages. Phones:
            a full-screen sheet over the map, kept mounted (and scrolled)
            while hidden; picking a spot on the map hides it. */}
        <aside
          id="map-panel"
          data-scroll-restoration-id="map-panel"
          className={cn(
            "z-20 overflow-y-auto bg-card max-md:absolute max-md:inset-0 max-md:pb-20 md:w-[420px] md:shrink-0 md:border-r",
            (!panelOpen || picking) && "max-md:invisible",
          )}
        >
          <Outlet />
        </aside>
        {!picking && (
          <Button
            type="button"
            onClick={() => setPanelOpen((o) => !o)}
            aria-controls="map-panel"
            aria-expanded={panelOpen}
            className="absolute bottom-8 left-1/2 z-30 -translate-x-1/2 rounded-full shadow-lg md:hidden"
          >
            {panelOpen ? (
              <>
                <MapIcon /> {t("map_show_map")}
              </>
            ) : (
              <>
                <List />{" "}
                {onMapHome ? t("map_show_list") : t("map_show_details")}
              </>
            )}
          </Button>
        )}
        <div className="relative min-w-0 flex-1">
          <div className="absolute top-3 left-3 z-10 flex flex-wrap gap-2">
            {languages.length > 1 && (
              <ContentLangSwitcher
                value={lang}
                languages={languages}
                onChange={setLang}
              />
            )}
            {areaLevels.length > 0 && (
              <AreaLayerSwitcher
                value={areaLevel}
                levels={areaLevels}
                onChange={setAreaLevel}
              />
            )}
            <ClusterSwitcher value={clusterPins} onChange={setClusterPins} />
            <PinSizeSwitcher value={pinSize} onChange={setPinSize} />
          </div>
          <MapView
            center={
              initialView ?? {
                lat: view.collection.centerLat,
                lng: view.collection.centerLng,
              }
            }
            zoom={initialView?.zoom ?? view.collection.zoom}
            holdInitialView={initialView !== null}
            onViewChange={onViewChange}
            markers={markers}
            cluster={clusterPins}
            pinSize={pinSize}
            activeId={placeId ?? null}
            hoverId={hoverPlaceId}
            focus={focus}
            areas={mapAreas}
            lines={overlay?.lines}
            pins={overlay?.pins}
            fitTo={overlay?.fitTo}
            onMapClick={overlay?.onMapClick}
            onCloseActive={
              placeId
                ? () => navigate({ to: "/$city/$slug", params: { city, slug } })
                : undefined
            }
            onMarkerClick={(id) => {
              if (picking) return;
              if (overlay?.onPlaceClick) {
                overlay.onPlaceClick(id);
                return;
              }
              // From one place to another: replace, so Back returns to
              // where the reader came from rather than the previous place.
              navigate({
                to: "/$city/$slug/p/$placeId",
                params: { city, slug, placeId: id },
                replace: isPeerOf("place"),
              });
            }}
            draft={picking ? { position: draft, onChange: setDraft } : null}
            me={geo.fix}
            follow={following}
            onFollowStop={stopFollowing}
          />
          {/* Bottom of the map: the locate button, and above the phone's
              panel button any card a page floats over the map. */}
          <div className="pointer-events-none absolute inset-x-3 bottom-24 z-10 flex flex-col items-end gap-2 md:bottom-9">
            <LocateButton
              status={geo.status}
              following={following}
              onClick={onLocate}
              className="pointer-events-auto"
            />
            {overlay?.card && (
              <div
                className={cn(
                  "pointer-events-auto w-full md:w-[380px] md:self-start",
                  panelOpen && "max-md:hidden",
                )}
              >
                {overlay.card}
              </div>
            )}
          </div>
        </div>
      </div>
    </MapPageContext.Provider>
  );
};

export const Route = createFileRoute("/$city/$slug")({
  validateSearch: mapSearchSchema,
  search: {
    middlewares: [retainSearchParams([...MAP_RETAINED_PARAMS])],
  },
  loaderDeps: ({ search }) => ({ lang: search.lang }),
  loader: async ({ params, deps, location }) => {
    // A place opened on a map: its server-rendered page leaves out the map's
    // whole place list (over a megabyte for a big map), which the browser
    // fetches after it opens. Search engines crawl thousands of these pages
    // and index the place's own page instead (the canonical), so they only
    // pay for the light part. The map's own page keeps the list: its links
    // are how crawlers reach the places.
    const withPlaces = !(
      import.meta.env.SSR && /\/p\/[^/]+\/?$/.test(location.pathname)
    );
    const data = await loadMap({
      data: { ...params, lang: deps.lang, withPlaces },
    });
    if (!data) throw notFound();
    return data;
  },
  // Leaf routes add the canonical link; children override these tags.
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const c = loaderData.view.collection;
    return {
      meta: seoMeta({
        title: `${withCity(c.title, c.city)} · Deep Cities`,
        description: [c.tagline, c.description]
          .flatMap((x) => (x ? [/[.!?]$/.test(x) ? x : `${x}.`] : []))
          .join(" "),
        path: mapPath(c),
        photoId: c.coverPhotoId,
      }),
    };
  },
  component: MapLayout,
});
