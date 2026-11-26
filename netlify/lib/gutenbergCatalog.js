const { promisify } = require('node:util');
const { gunzip } = require('node:zlib');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { GUTENBERG_MIRROR } = require('../../gutenbergUrls');

const CATALOG_URL = `${GUTENBERG_MIRROR}/cache/epub/feeds/pg_catalog.csv.gz`;
const CATALOG_PATH = join(__dirname, '..', 'data', 'pg_catalog.csv.gz');
const CATALOG_COLUMNS = 'Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_RETRY_MS = 5 * 60 * 1000;
const RESULT_LIMIT = 25;
const unzip = promisify(gunzip);

let catalog;
let expiresAt = 0;
let pendingCatalog;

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

async function loadCatalog() {
  let snapshot;
  try {
    snapshot = await readFile(CATALOG_PATH);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const archive = snapshot ?? await downloadCatalogArchive(20_000);
  return { books: await parseCatalog(archive), packaged: Boolean(snapshot) };
}

async function getCatalog() {
  if (catalog && Date.now() < expiresAt) return catalog;

  pendingCatalog ??= loadCatalog()
    .then(({ books, packaged }) => {
      catalog = books;
      expiresAt = packaged ? Infinity : Date.now() + CATALOG_TTL_MS;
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
  for (const book of await getCatalog()) {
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

module.exports = { CATALOG_PATH, downloadCatalogArchive, parseCatalog, searchGutenbergBooks };
