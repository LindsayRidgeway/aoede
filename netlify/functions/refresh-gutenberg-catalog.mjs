export const config = { schedule: '17 13 * * 1' };

export default async function refreshGutenbergCatalog() {
  const hook = process.env.GUTENBERG_CATALOG_BUILD_HOOK || '';
  if (!/^https:\/\/api\.netlify\.com\/build_hooks\/[a-z\d]+$/i.test(hook)) {
    throw new Error('The Gutenberg catalog build hook is missing or invalid.');
  }

  let response;
  try {
    response = await fetch(hook, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('Could not reach Netlify to request a Gutenberg catalog build.');
  }

  if (!response.ok) {
    throw new Error(`Netlify rejected the Gutenberg catalog build with HTTP ${response.status}.`);
  }

  return new Response(null, { status: 202 });
}
