export const config = { schedule: '17 13 * * 1' };

export default async function queueGutenbergCatalogRefresh(_request, context) {
  const token = process.env.GUTENBERG_CATALOG_REFRESH_TOKEN;
  if (!token) {
    throw new Error('The Gutenberg catalog refresh token is missing.');
  }

  const siteName = context?.site?.name;
  if (siteName !== 'aoede-site') {
    throw new Error('The Gutenberg catalog refresh is configured for the Aoede Netlify site.');
  }
  const workerUrl = `https://${siteName}.netlify.app/.netlify/functions/refresh-gutenberg-catalog-background`;

  let response;
  try {
    response = await fetch(workerUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('Could not reach the Gutenberg catalog refresh worker.');
  }

  if (response.status !== 202) {
    throw new Error(`Netlify returned HTTP ${response.status} while queuing a Gutenberg catalog refresh.`);
  }

  console.info('Queued the weekly Gutenberg catalog refresh.');
  return new Response(null, { status: 202 });
}
