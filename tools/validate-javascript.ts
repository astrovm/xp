import { join } from "node:path";

const PROJECT_DIR = join(import.meta.dir, "..");
export async function validateJavaScript(
  siteDirectory = join(PROJECT_DIR, "site"),
) {
  const parser = new Bun.Transpiler({ loader: "js" });
  const files = [
    ...new Bun.Glob("**/*.js").scanSync({
      cwd: siteDirectory,
      onlyFiles: true,
    }),
  ].sort();

  for (const relativePath of files) {
    const path = join(siteDirectory, relativePath);
    try {
      parser.scan(await Bun.file(path).text());
    } catch (error) {
      console.error(`Invalid JavaScript in site/${relativePath}`);
      throw error;
    }
  }

  return files.length;
}

/** The command line: validates site/ and prints how many files it read. */
export async function runJavaScriptValidation(siteDirectory?: string) {
  console.log(
    `Validated ${await validateJavaScript(siteDirectory)} browser JavaScript files.`,
  );
}

// Stryker disable next-line all: only a subprocess runs the entry point, and Stryker records coverage only in the test process, so it marks these lines as not covered.
if (import.meta.main) await runJavaScriptValidation();
