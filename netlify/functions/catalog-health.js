const { connectLambda } = require('@netlify/blobs');
const { getCatalogHealth } = require('../lib/gutenbergCatalog');

exports.handler = async (event) => {
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
  try {
    if (event.blobs) connectLambda(event);
    return { statusCode: 200, headers, body: JSON.stringify(await getCatalogHealth()) };
  } catch {
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Catalog status is unavailable' }) };
  }
};
