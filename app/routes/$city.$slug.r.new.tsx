import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BACK_LINK_CLASS, BackLink } from "~/components/BackLink";
import { RouteForm } from "~/components/RouteForm";
import { useMapPage } from "~/lib/map-page";
import { useViewer } from "~/lib/use-viewer";

const NewRoute = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const viewer = useViewer();
  const { view, setTab } = useMapPage();
  const slug = view.collection.slug;
  const city = view.collection.citySlug;
  useEffect(() => setTab("routes"), [setTab]);

  return (
    <div className="space-y-5 p-5">
      <BackLink
        fallback={
          <Link
            to="/$city/$slug"
            params={{ city, slug }}
            search={{ tab: "routes" }}
            className={BACK_LINK_CLASS}
          >
            <ArrowLeft className="size-4" /> {t("route_back")}
          </Link>
        }
      />
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("route_new_title")}</h1>
        <p className="text-sm text-muted-foreground">{t("route_new_intro")}</p>
      </div>
      {!viewer ? (
        <p className="text-sm">
          <Link
            to="/auth"
            rel="nofollow"
            search={{ next: `/${city}/${slug}/r/new` }}
            className="text-primary underline"
          >
            {t("new_sign_in")}
          </Link>
        </p>
      ) : !view.can.propose ? (
        <p className="rounded-md bg-muted p-3 text-sm">
          {t("new_not_allowed")}
        </p>
      ) : (
        <RouteForm
          initial={null}
          onDone={(res) =>
            res.status === "approved" && res.routeId
              ? navigate({
                  to: "/$city/$slug/r/$routeId",
                  params: { city, slug, routeId: res.routeId },
                  replace: true,
                })
              : navigate({
                  to: "/$city/$slug/review",
                  params: { city, slug },
                  search: { tab: "mine" },
                  replace: true,
                })
          }
        />
      )}
    </div>
  );
};

export const Route = createFileRoute("/$city/$slug/r/new")({
  component: NewRoute,
});
