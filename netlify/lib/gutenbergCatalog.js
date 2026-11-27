const { promisify } = require('node:util');
const { gunzip, gzipSync } = require('node:zlib');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { getStore } = require('@netlify/blobs');
const { GUTENBERG_MIRROR } = require('../../gutenbergUrls');

const CATALOG_URL = `${GUTENBERG_MIRROR}/cache/epub/feeds/pg_catalog.csv.gz`;
const CATALOG_PATH = join(__dirname, '..', 'data', 'pg_catalog.csv.gz');
const CATALOG_HEALTH_PATH = join(__dirname, '..', 'data', 'catalog-health.json');
const CATALOG_STORE = 'gutenberg-catalog';
const CATALOG_KEY = 'pg_catalog.csv.gz';
const CATALOG_COLUMNS = 'Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves';
const CATALOG_TTL_MS = 15 * 60 * 1000;
const MIRROR_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_RETRY_MS = 5 * 60 * 1000;
const RESULT_LIMIT = 25;
const unzip = promisify(gunzip);

let catalog;
let expiresAt = 0;
let pendingCatalog;
let packagedHealth;

const normalize = (value) => value.normalize('NFD').toLowerCase()
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function* readRows(csv) {
  // Match a full CSV field and its delimiter, including quoted line breaks and escaped quotes.
  const fieldPattern = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/y;
  let row = [];
  fieldPattern.lastIndex = csv.charCodeAt(0) === 0xfeff ? 1 : 0;

  while (fieldPattern.lastIndex < csv.length || row.length > 0) {
    const field = fieldPattern.exec(csv);
    if (!field) throw new Error('Invalid Project Gutenberg catalog CSV');

    const value = field[1];
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (field[2] !== ',') {
      yield row;
      row = [];
    }
  }
}

async function downloadCatalogArchive(timeout) {
  const response = await fetch(CATALOG_URL, {
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`Gutenberg catalog mirror returned HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function parseCatalog(gzip) {
  const rows = readRows((await unzip(gzip)).toString('utf8'));
  if (rows.next().value?.join(',') !== CATALOG_COLUMNS) {
    throw new Error('Unexpected Project Gutenberg catalog columns');
  }

  const books = [];
  for (const [bookId, type, , title, languages, authors, subjects, classification, shelves] of rows) {
    if (type !== 'Text' || !/^\d+$/.test(bookId) || !title) continue;

    const author = authors || 'Unknown';
    const language = languages.split(';')[0].trim() || 'en';
    const titleIndex = normalize(title);
    const authorIndex = normalize(authors);
    const subjectIndex = normalize(`${subjects} ${classification} ${shelves}`);
    books.push({ bookId, title, author, language, titleIndex, authorIndex, subjectIndex });
  }
  if (books.length === 0) throw new Error('Project Gutenberg catalog contains no books');
  return books;
}

function catalogStore(timeout) {
  const signal = AbortSignal.timeout(timeout);
  return getStore({
    name: CATALOG_STORE,
    fetch: (url, options) => fetch(url, { ...options, signal }),
  });
}

function readHealth(metadata, source) {
  const { validatedAt, bookCount } = metadata ?? {};
  if (typeof validatedAt !== 'string' || !Number.isFinite(Date.parse(validatedAt)) ||
      !Number.isSafeInteger(bookCount) || bookCount <= 0) return null;

  return { validatedAt, bookCount, source };
}

const isNewer = (candidate, current) => candidate &&
  (!current?.validatedAt || Date.parse(candidate.validatedAt) > Date.parse(current.validatedAt));

function getPackagedHealth() {
  packagedHealth ??= readFile(CATALOG_HEALTH_PATH, 'utf8')
    .then((text) => readHealth(JSON.parse(text), 'packaged'))
    .catch((error) => {
      if (error.code !== 'ENOENT') console.error('Cannot read packaged Gutenberg health:', error.message);
      return null;
    });
  return packagedHealth;
}

async function getStoredReference() {
  try {
    const store = catalogStore(6_000);
    const entry = await store.getMetadata(CATALOG_KEY);
    const health = readHealth(entry?.metadata, 'blob');
    return health ? { store, etag: entry.etag, health } : null;
  } catch (error) {
    if (error.name !== 'MissingBlobsEnvironmentError') {
      console.error('Cannot read Gutenberg catalog storage:', error.message);
    }
    return null;
  }
}

async function readStoredCatalog(stored, fallbackHealth) {
  try {
    const archive = await stored.store.getWithMetadata(CATALOG_KEY, { type: 'arrayBuffer' });
    const health = readHealth(archive?.metadata, 'blob');
    if (!archive?.data || !isNewer(health, fallbackHealth)) return null;

    const books = await parseCatalog(Buffer.from(archive.data));
    if (books.length !== health.bookCount) throw new Error('Stored Gutenberg catalog book count does not match');
    return { books, health, etag: archive.etag };
  } catch (error) {
    console.error('Cannot read stored Gutenberg catalog:', error.message);
    return null;
  }
}

async function loadCatalog() {
  const [packaged, stored] = await Promise.all([getPackagedHealth(), getStoredReference()]);
  const cachedBlob = catalog?.health.source === 'blob' ? catalog : null;
  const fallbackHealth = cachedBlob?.health ?? packaged;

  if (stored && isNewer(stored.health, fallbackHealth)) {
    if (cachedBlob?.etag && cachedBlob.etag === stored.etag && cachedBlob.books.length === stored.health.bookCount) {
      return { ...cachedBlob, health: stored.health };
    }
    const newerCatalog = await readStoredCatalog(stored, fallbackHealth);
    if (newerCatalog) return newerCatalog;
  }

  if (cachedBlob || catalog?.health.source === 'packaged') return catalog;

  try {
    const books = await parseCatalog(await readFile(CATALOG_PATH));
    const validatedAt = packaged?.bookCount === books.length ? packaged.validatedAt : null;
    return { books, health: { validatedAt, bookCount: books.length, source: 'packaged' } };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Cannot read packaged Gutenberg catalog:', error.message);
  }

  if (catalog?.health.source === 'mirror' && Date.now() - Date.parse(catalog.health.validatedAt) < MIRROR_TTL_MS) {
    return catalog;
  }
  const books = await parseCatalog(await downloadCatalogArchive(20_000));
  const health = { validatedAt: new Date().toISOString(), bookCount: books.length, source: 'mirror' };
  return { books, health };
}

async function getCatalogHealth() {
  const [packaged, stored] = await Promise.all([getPackagedHealth(), getStoredReference()]);
  const health = isNewer(stored?.health, packaged) ? stored.health : packaged;
  if (!health) throw new Error('No validated Gutenberg catalog snapshot metadata is available');
  return health;
}

async function refreshStoredCatalog() {
  const archive = await downloadCatalogArchive(110_000);
  const books = await parseCatalog(archive);
  const metadata = { validatedAt: new Date().toISOString(), bookCount: books.length };
  // Change the ETag even when Gutenberg sends the same bytes so edge readers see the new metadata.
  // An empty gzip member with a validation time leaves the uncompressed CSV unchanged.
  const marker = gzipSync('');
  marker.writeUInt32LE(Math.floor(Date.parse(metadata.validatedAt) / 1000), 4);
  await catalogStore(20_000).set(CATALOG_KEY, new Blob([archive, marker]), { metadata });
  return metadata;
}

async function getCatalog() {
  if (catalog && Date.now() < expiresAt) return catalog;

  pendingCatalog ??= loadCatalog()
    .then((loadedCatalog) => {
      catalog = loadedCatalog;
      expiresAt = Date.now() + CATALOG_TTL_MS;
      return catalog;
    })
    .catch((error) => {
      if (!catalog) throw error;
      console.error('Unable to refresh the Project Gutenberg catalog:', error.message);
      expiresAt = Date.now() + CATALOG_RETRY_MS;
      return catalog;
    })
    .finally(() => { pendingCatalog = undefined; });

  return pendingCatalog;
}

async function searchGutenbergBooks(query) {
  const normalizedQuery = typeof query === 'string' ? normalize(query) : '';
  if (!normalizedQuery) return [];

  const terms = normalizedQuery.split(' ');
  const matches = [];
  const { books } = await getCatalog();
  for (const book of books) {
    const { bookId, titleIndex, authorIndex, subjectIndex } = book;
    if (bookId === normalizedQuery || titleIndex === normalizedQuery) {
      matches.push({ book, rank: 0 });
    } else if (titleIndex.includes(normalizedQuery)) {
      matches.push({ book, rank: 1 });
    } else if (terms.every((term) => titleIndex.includes(term) || authorIndex.includes(term))) {
      matches.push({ book, rank: 2 });
    } else if (terms.every((term) => titleIndex.includes(term) || authorIndex.includes(term) || subjectIndex.includes(term))) {
      matches.push({ book, rank: 3 });
    }
  }

  return matches.sort((a, b) => a.rank - b.rank).slice(0, RESULT_LIMIT)
    .map(({ book: { bookId, title, author, language } }) => ({ bookId, title, author, language }));
}

module.exports = {
  CATALOG_PATH,
  downloadCatalogArchive,
  getCatalogHealth,
  parseCatalog,
  refreshStoredCatalog,
  searchGutenbergBooks,
};
