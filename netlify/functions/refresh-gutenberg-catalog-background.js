const { timingSafeEqual } = require('node:crypto');
const { connectLambda } = require('@netlify/blobs');
const { refreshStoredCatalog } = require('../lib/gutenbergCatalog');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: { Allow: 'POST' }, body: '' };
  }

  const token = process.env.GUTENBERG_CATALOG_REFRESH_TOKEN;
  if (!token) return { statusCode: 503, body: '' };

  const expected = Buffer.from(`Bearer ${token}`);
  const headers = event.headers || {};
  const supplied = Buffer.from(headers.authorization || headers.Authorization || '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return { statusCode: 401, body: '' };
  }

  try {
    connectLambda(event);
    const { validatedAt, bookCount } = await refreshStoredCatalog();
    console.info(`Refreshed the Gutenberg catalog at ${validatedAt} with ${bookCount} books.`);
    return { statusCode: 204, body: '' };
  } catch (error) {
    const detail = error instanceof Error ? error.message.replaceAll(token, '[redacted]') : 'Unknown error';
    console.error('Gutenberg catalog refresh failed:', detail);
    throw new Error('Gutenberg catalog refresh failed.');
  }
};
