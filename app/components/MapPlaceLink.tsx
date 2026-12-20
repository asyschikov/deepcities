import { useLinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { placePath } from "~/lib/cities";

/**
 * A place in a map's list. A click opens it inside the map, as any map link
 * does, but the href is the place's own page (its canonical URL), so search
 * engines and new tabs get that light page instead of a heavy map-view copy.
 */
export const MapPlaceLink = ({
  city,
  slug,
  place,
  className,
  children,
}: {
  city: string;
  slug: string;
  place: { id: string; title: string };
  className?: string;
  children: ReactNode;
}) => {
  const props = useLinkProps({
    to: "/$city/$slug/p/$placeId",
    params: { city, slug, placeId: place.id },
  });
  return (
    <a {...props} href={placePath(city, place)} className={className}>
      {children}
    </a>
  );
};
