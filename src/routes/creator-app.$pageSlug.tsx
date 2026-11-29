import { createFileRoute, notFound } from "@tanstack/react-router";
import { getPublicProfileForRequest } from "@/lib/profile.functions";
import { appPageSystemForSlug } from "@/lib/page-systems";
import { publicPageHead } from "@/lib/open-graph";
import { PublicProfileView } from "./$username";

// Reversible router rewrites select this public sibling before app dashboard auth guards.
export const Route = createFileRoute("/creator-app/$pageSlug")({
  loader: async ({ context, params }) => {
    if (!context.customDomain || !appPageSystemForSlug(params.pageSlug)) throw notFound();
    const data = await context.queryClient.ensureQueryData({
      queryKey: ["public-profile", context.customDomain, params.pageSlug],
      queryFn: () => getPublicProfileForRequest({ data: { segments: [params.pageSlug] } }),
    });
    if (!data || data.notFound || data.customDomain !== context.customDomain) throw notFound();
    return data;
  },
  head: ({ loaderData }) =>
    loaderData
      ? publicPageHead(loaderData, import.meta.env.VITE_PUBLIC_URL)
      : { meta: [{ title: "Not found" }] },
  component: CustomDomainAppPage,
});

function CustomDomainAppPage() {
  const data = Route.useLoaderData();
  return (
    <PublicProfileView
      data={data}
      username={data.profile.username}
      activeSlug={data.activePageSlug}
    />
  );
}
