type NetlifyGeoContext = {
  geo?: { country?: { code?: string; name?: string } };
};

export default async function detectCountry(_request: Request, context: NetlifyGeoContext) {
  const country = String(context.geo?.country?.code ?? "").toUpperCase();
  return Response.json({
    country: /^[A-Z]{2}$/.test(country) ? country : null,
    countryName: context.geo?.country?.name ?? null,
  }, {
    headers: {
      "Cache-Control": "private, no-store",
      "Vary": "x-nf-client-connection-ip",
    },
  });
}
