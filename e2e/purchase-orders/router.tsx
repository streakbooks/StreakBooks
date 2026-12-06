/* eslint-disable react-refresh/only-export-components -- Screen fixture emulates the router's mixed exports. */
import { forwardRef, useSyncExternalStore, type AnchorHTMLAttributes } from "react";
import { role } from "./context";
export const createFileRoute =
  (_path: string) =>
  <T extends { validateSearch?: (value: Record<string, unknown>) => unknown }>(options: T) => ({
    options,
    useSearch() {
      const search = useSyncExternalStore(
        (notify) => {
          window.addEventListener("popstate", notify);
          return () => window.removeEventListener("popstate", notify);
        },
        () => location.search,
      );
      return options.validateSearch?.(Object.fromEntries(new URLSearchParams(search)));
    },
    useNavigate:
      () =>
      ({ search }: { search: { queue?: string } }) => {
        const url = new URL(location.href);
        if (search.queue) url.searchParams.set("queue", search.queue);
        else url.searchParams.delete("queue");
        history.pushState(null, "", url);
        window.dispatchEvent(new PopStateEvent("popstate"));
      },
  });
type Props = AnchorHTMLAttributes<HTMLAnchorElement> & {
  to: string;
  params?: Record<string, string>;
  search?: unknown;
};
export const Link = forwardRef<HTMLAnchorElement, Props>(function Link(
  { to, params, search: _search, ...props },
  ref,
) {
  return (
    <a
      {...props}
      ref={ref}
      href={Object.entries(params ?? {}).reduce(
        (url, [key, value]) => url.replace(`$${key}`, value),
        to,
      )}
    />
  );
});
export const useNavigate = () => (destination: unknown) => {
  document.body.dataset.destination = JSON.stringify(destination);
};
export const useRouteContext = () => ({ user: { id: role === "reviewer" ? "reviewer" : "maker" } });
