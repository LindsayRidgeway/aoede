const { dirname, join } = require('node:path');
const { mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { CATALOG_PATH, downloadCatalogArchive, parseCatalog } = require('../netlify/lib/gutenbergCatalog');

async function prepareGutenbergCatalog() {
  const archive = await downloadCatalogArchive(60_000);
  const books = await parseCatalog(archive);
  const health = { validatedAt: new Date().toISOString(), bookCount: books.length };
  const catalogDirectory = dirname(CATALOG_PATH);
  const temporaryPath = `${CATALOG_PATH}.${process.pid}.tmp`;
  await mkdir(catalogDirectory, { recursive: true });

  try {
    await writeFile(temporaryPath, archive);
    await rename(temporaryPath, CATALOG_PATH);
    await writeFile(join(catalogDirectory, 'catalog-health.json'), `${JSON.stringify(health)}\n`);
  } finally {
    await rm(temporaryPath, { force: true });
  }

  console.log(`Prepared Project Gutenberg catalog with ${books.length} books`);
}

prepareGutenbergCatalog().catch((error) => {
  console.error('Failed to prepare the Project Gutenberg catalog:', error);
  process.exitCode = 1;
});
