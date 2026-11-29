import { describe, expect, test } from "bun:test";

import {
  handleCatalogRequest,
  legacyAssetUrl,
  parseGameDetails,
  parseSearchResults,
} from "../catalog/catalog";
import catalogWorker from "../worker/catalog-worker";

const uuid = "a2fb012a-b14c-6921-b688-403571e42bb0";
const searchHtml = `
<div class="fp-search-result">
  <a class="fp-search-result-logo" href="/view?id=${uuid}" data-src="logo"></a>
  <div class="fp-search-result-text">
    <div class="fp-search-result-header">
      <a class="fp-search-result-title" href="/view?id=${uuid}">Bike Mania Arena</a>
      <span class="fp-search-result-creator">by Flash Games 247</span>
    </div>
    <div class="fp-search-result-info">Flash game - <span class="fp-search-result-tags">Sports - Motocross - Auto-zipped</span></div>
  </div>
</div>`;
const detailsHtml = `
<div class="header-large">Bike Mania Arena</div>
<div class="player-container"
  data-game-zip="https://download.unstable.life/gib-roms/Games/${uuid}-1651457108151.zip"
  data-legacy-server="https://infinity.unstable.life/Flashpoint/Legacy/htdocs"
  data-launch-command="http://localflash/bikemaniaarena1/bike-mania-arena-1.swf"
  data-id="${uuid}"></div>
<div class="row"><div class="field">Developer:</div><div class="value">Flash Games 247</div></div>
<div class="row"><div class="field">Library:</div><div class="value">Games</div></div>
<div class="row"><div class="field">Platform:</div><div class="value">Flash</div></div>
<div class="row"><div class="field">Status:</div><div class="value">Playable</div></div>
<div class="row"><div class="field">Tags:</div><div class="value"><ul><li>Sports</li><li>Motocross</li></ul></div></div>
<div class="row"><div class="field">Application Path:</div><div class="value">FPSoftware\\Flash\\flashplayer_32_sa.exe</div></div>`;

describe("Flashpoint catalog parsing", () => {
  test("parses search results and safely decodes text", () => {
    const results = parseSearchResults(searchHtml);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      uuid,
      title: "Bike Mania Arena",
      developer: "Flash Games 247",
      platform: "Flash",
      tags: ["Sports", "Motocross", "Auto-zipped"],
    });
    expect(
      parseSearchResults(
        searchHtml.replace(
          "Bike Mania Arena",
          "&lt;b&gt;Bike Mania Arena&lt;/b&gt;",
        ),
      )[0].title,
    ).toBe("Bike Mania Arena");
    expect(
      parseSearchResults(
        searchHtml.replace(
          "Bike Mania Arena",
          "&amp;lt;b&amp;gt;Bike Mania Arena&amp;lt;/b&amp;gt;",
        ),
      )[0].title,
    ).toBe("&lt;b&gt;Bike Mania Arena&lt;/b&gt;");
  });

  test("parses GameZIP and Legacy compatibility", () => {
    const details = parseGameDetails(detailsHtml, "https://xp.example", uuid);
    expect(details).toMatchObject({
      compatible: true,
      packageType: "gamezip",
      legacyFallback: true,
      downloadUrl: `https://xp.example/api/games/${uuid}/download`,
      tags: ["Sports", "Motocross"],
    });

    const unsupported = parseGameDetails(
      detailsHtml
        .replace(/data-game-zip="[^"]+"/, 'data-game-zip=""')
        .replace(/data-legacy-server="[^"]+"/, 'data-legacy-server=""'),
      "https://xp.example",
      uuid,
    );
    expect(unsupported.compatible).toBeFalse();
    const legacy = parseGameDetails(
      detailsHtml.replace(/data-game-zip="[^"]+"/, 'data-game-zip=""'),
      "https://xp.example",
      uuid,
    );
    expect(legacy.compatible).toBeTrue();
    expect(legacy.packageType).toBe("legacy");
  });

  test("accepts safe Legacy paths and rejects traversal", () => {
    expect(legacyAssetUrl("content/localflash/game/main.swf")).toBe(
      "https://infinity.unstable.life/Flashpoint/Legacy/htdocs/localflash/game/main.swf",
    );
    expect(() => legacyAssetUrl("content/localflash/../secret")).toThrow(
      "Invalid Legacy",
    );
  });
});

describe("shared catalog request handler", () => {
  test("serves search results in both local and Worker entrypoints", async () => {
    const fetcher = async () =>
      new Response(searchHtml, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    const request = new Request("https://xp.example/api/games?q=bike%20mania");
    const localResponse = await handleCatalogRequest(request, fetcher);
    expect(localResponse.status).toBe(200);
    expect((await localResponse.json()).games[0].title).toBe(
      "Bike Mania Arena",
    );

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = fetcher as unknown as typeof fetch;
      const workerResponse = await catalogWorker.fetch(request);
      expect(workerResponse.status).toBe(200);
      expect((await workerResponse.json()).games[0].title).toBe(
        "Bike Mania Arena",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("validates methods, queries, and UUID routes", async () => {
    expect(
      (
        await handleCatalogRequest(
          new Request("https://xp.example/api/games", {
            method: "POST",
          }),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await handleCatalogRequest(
          new Request("https://xp.example/api/games?q="),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handleCatalogRequest(
          new Request("https://xp.example/api/games/not-a-uuid"),
        )
      ).status,
    ).toBe(404);
  });
});

describe("catalog proxy and upstream failures", () => {
  const request = (path: string, method = "GET") =>
    new Request(`https://xp.example${path}`, { method });
  const legacyHtml = detailsHtml.replace(
    /data-game-zip="[^"]+"/,
    'data-game-zip=""',
  );
  test("OPTIONS advertises only supported methods without contacting upstream", async () => {
    const result = await handleCatalogRequest(
      request("/api/games", "OPTIONS"),
      async () => {
        throw new Error("unexpected fetch");
      },
    );
    expect(result.status).toBe(204);
    expect(result.headers.get("access-control-allow-methods")).toBe(
      "GET, OPTIONS",
    );
  });
  test("details hide private upstream URLs and normalize UUID case", async () => {
    const seen: string[] = [];
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid.toUpperCase()}`),
      async (url) => {
        seen.push(String(url));
        return new Response(detailsHtml);
      },
    );
    const body = await result.json();
    expect(body.uuid).toBe(uuid);
    expect(body.downloadUrl).toBe(
      `https://xp.example/api/games/${uuid}/download`,
    );
    expect(body.gameZipUrl).toBeUndefined();
    expect(body.legacyServerUrl).toBeUndefined();
    expect(seen[0]).toContain(uuid);
  });
  for (const kind of ["logo", "download", "asset"] as const) {
    test(`${kind} forwards bytes and permitted headers with its cache policy`, async () => {
      const seen: string[] = [];
      const result = await handleCatalogRequest(
        request(
          `/api/games/${uuid}/${kind}?path=content/localflash/assets/a.bin`,
        ),
        async (url) => {
          seen.push(String(url));
          if (String(url).includes("?id=")) return new Response(detailsHtml);
          return new Response(Uint8Array.of(1, 2, 3), {
            headers: {
              "content-type": "application/octet-stream",
              "content-length": "3",
              "content-disposition": "inline",
              etag: "synthetic-etag",
              "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
              "set-cookie": "do-not-proxy=this",
            },
          });
        },
      );
      expect(result.status).toBe(200);
      expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([
        1, 2, 3,
      ]);
      expect(result.headers.get("etag")).toBe("synthetic-etag");
      expect(result.headers.get("content-length")).toBe("3");
      expect(result.headers.get("set-cookie")).toBeNull();
      expect(result.headers.get("access-control-allow-origin")).toBe("*");
      expect(result.headers.get("cache-control")).toBe(
        `public, max-age=${kind === "download" ? 3600 : 86400}`,
      );
      if (kind === "logo")
        expect(seen[0]).toContain(`/Logos/a2/fb/${uuid}.png`);
      if (kind === "asset")
        expect(seen.at(-1)).toEndWith("/localflash/assets/a.bin");
    });
    test(`${kind} never lets archived pages run scripts on the site`, async () => {
      const upstreamType = kind === "logo" ? "image/svg+xml" : "text/html";
      const result = await handleCatalogRequest(
        request(`/api/games/${uuid}/${kind}?path=content/localflash/page.html`),
        async (url) =>
          String(url).includes("?id=")
            ? new Response(detailsHtml)
            : new Response("<script>parent.stolen = true</script>", {
                headers: { "content-type": upstreamType },
              }),
      );
      expect(result.status).toBe(200);
      expect(result.headers.get("content-security-policy")).toBe("sandbox");
      expect(result.headers.get("x-content-type-options")).toBe("nosniff");
      expect(result.headers.get("content-type")).toBe(
        kind === "logo" ? upstreamType : "application/octet-stream",
      );
    });
    test(`${kind} reports unavailable upstream content`, async () => {
      const result = await handleCatalogRequest(
        request(`/api/games/${uuid}/${kind}?path=content/localflash/a.swf`),
        async (url) =>
          new Response(String(url).includes("?id=") ? detailsHtml : "missing", {
            status: String(url).includes("?id=") ? 200 : 404,
          }),
      );
      expect(result.status).toBe(kind === "download" ? 502 : 404);
      expect(result.headers.get("cache-control")).toBe("no-store");
      expect((await result.json()).error).toBeTruthy();
    });
  }
  for (const action of ["download", "asset"]) {
    test(`${action} enforces legacy size limits`, async () => {
      const seen: string[] = [];
      const result = await handleCatalogRequest(
        request(`/api/games/${uuid}/${action}?path=content/localflash/a.swf`),
        async (url) => {
          seen.push(String(url));
          return String(url).includes("?id=")
            ? new Response(legacyHtml)
            : new Response("oversized", {
                headers: { "content-length": String(1024 ** 3) },
              });
        },
      );
      expect(result.status).toBe(413);
      expect(seen.at(-1)).toStartWith("https://infinity.unstable.life/");
      expect((await result.json()).error).toContain("size limit");
    });
    test(`${action} rejects incompatible games before fetching assets`, async () => {
      let calls = 0;
      const result = await handleCatalogRequest(
        request(`/api/games/${uuid}/${action}`),
        async () => {
          calls++;
          return new Response(detailsHtml.replace(">Flash<", ">Java<"));
        },
      );
      expect(result.status).toBe(422);
      expect(calls).toBe(1);
    });
  }
  test("legacy downloads without length metadata still stream bytes", async () => {
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid}/download`),
      async (url) =>
        String(url).includes("?id=")
          ? new Response(legacyHtml)
          : new Response(Uint8Array.of(70, 87, 83)),
    );
    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe("application/octet-stream");
    expect(await result.text()).toBe("FWS");
  });
  test("legacy assets without length metadata stop at the size limit", async () => {
    const chunk = new Uint8Array(16 * 1024 * 1024);
    let sent = 0;
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid}/asset?path=content/localflash/huge.bin`),
      async (url) =>
        String(url).includes("?id=")
          ? new Response(legacyHtml)
          : new Response(
              new ReadableStream({
                pull(controller) {
                  sent += 1;
                  controller.enqueue(chunk);
                  if (sent > 8) controller.close();
                },
              }),
            ),
    );
    expect(result.status).toBe(200);
    await expect(result.arrayBuffer()).rejects.toThrow(
      "Legacy asset exceeds the supported size limit.",
    );
    expect(sent).toBeLessThan(8);
  });
  test("logos without a type are served as plain bytes", async () => {
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid}/logo`),
      async (url) =>
        String(url).includes("?id=")
          ? new Response(detailsHtml)
          : new Response(Uint8Array.of(137, 80, 78, 71)),
    );
    expect(result.headers.get("content-type")).toBe("application/octet-stream");
  });
  test("legacy assets without a body return an empty file", async () => {
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid}/asset?path=content/localflash/empty.txt`),
      async (url) =>
        String(url).includes("?id=")
          ? new Response(legacyHtml)
          : new Response(null),
    );
    expect(result.status).toBe(200);
    expect(await result.text()).toBe("");
  });
  for (const path of ["/api/games?q=test", `/api/games/${uuid}`]) {
    for (const failure of [
      new Error("synthetic network failure"),
      "opaque failure",
      null,
    ]) {
      test(`${path} reports ${String(failure)} as a noncacheable upstream failure`, async () => {
        const result = await handleCatalogRequest(request(path), async () => {
          throw failure;
        });
        expect(result.status).toBe(502);
        expect(result.headers.get("cache-control")).toBe("no-store");
        expect((await result.json()).error).toContain(
          failure instanceof Error
            ? failure.message
            : path.includes("?q=")
              ? "Catalog search failed"
              : "Game lookup failed",
        );
      });
    }
  }
  test("upstream HTTP failures are reported before parsing", async () => {
    const result = await handleCatalogRequest(
      request(`/api/games/${uuid}`),
      async () => new Response("", { status: 503 }),
    );
    expect(result.status).toBe(502);
    expect((await result.json()).error).toContain("503");
  });
  test("untrusted ZIP URLs never become download targets", () => {
    for (const url of [
      "not a url",
      "https://untrusted.example/archive.zip",
      "https://download.unstable.life/other.zip",
    ]) {
      const details = parseGameDetails(
        detailsHtml.replace(/data-game-zip="[^"]+"/, `data-game-zip="${url}"`),
        "https://xp.example",
        uuid,
      );
      expect(details.packageType).toBe("legacy");
    }
    expect(
      parseSearchResults(
        searchHtml.replace("Bike Mania Arena", "&#x41;&#66;"),
      )[0].title,
    ).toBe("AB");
  });
  test("legacy asset path validation rejects empty, long, encoded and malformed paths", () => {
    for (const path of [
      undefined,
      "a".repeat(2049),
      "content/host",
      "content/host/./file",
      "content//file",
      "content/host/a\\b",
      "content/host/a\0b",
      "content/ho@st/file",
      "content/host/%2e%2e/secret",
      "%invalid",
    ])
      expect(() => legacyAssetUrl(path)).toThrow();
  });
});

describe("catalog parsing edge cases", () => {
  test("ignores pages without results and incomplete result blocks", () => {
    expect(parseSearchResults("<main>No games</main>")).toEqual([]);
    expect(
      parseSearchResults(`
<div class="fp-search-result"><a class="fp-search-result-title" href="/view?id=${uuid}">No info</a></div>
<div class="fp-search-result"><a class="fp-search-result-title">No link</a></div>
<div class="fp-search-result"><a href="/view?id=${"z".repeat(36)}"></a></div>`),
    ).toEqual([
      {
        uuid,
        title: "No info",
        developer: "",
        platform: "",
        tags: [],
        logoUrl: `/api/games/${uuid}/logo`,
        potentiallyCompatible: false,
      },
    ]);
  });

  test("describes pages without metadata as incompatible and keeps the first row", () => {
    const details = parseGameDetails(
      '<div class="row"><div class="field">Platform:</div><div class="value">Flash</div></div><div class="row"><div class="field">Platform:</div><div class="value">HTML5</div></div>',
      "https://xp.example",
      uuid.toUpperCase(),
    );
    expect(details).toMatchObject({
      uuid,
      title: "",
      developer: "",
      library: "",
      platform: "Flash",
      status: "",
      applicationPath: "",
      tags: [],
      packageType: null,
      compatible: false,
    });
    expect(parseGameDetails("", "https://xp.example", uuid).platform).toBe("");
    expect(() =>
      parseGameDetails(detailsHtml, "https://xp.example", "bad"),
    ).toThrow("Invalid game UUID");
  });

  test("routes the root path and missing queries", async () => {
    expect(
      (await handleCatalogRequest(new Request("https://xp.example/"))).status,
    ).toBe(404);
    expect(
      (await handleCatalogRequest(new Request("https://xp.example/api/games/")))
        .status,
    ).toBe(400);
  });
});

describe("catalog search parsing details", () => {
  const result = ({
    id = uuid,
    title = '<a class="fp-search-result-title" href="/view?id=ID">Title</a>',
    rest = "",
  }) => `<div class="fp-search-result">${title.replace("ID", id)}${rest}</div>`;

  test("normalizes text, creators, platforms and tags", () => {
    const [game] = parseSearchResults(
      result({
        title: `<a class="fp-search-result-title" href="/view?id=ID">Bike<br>Mania  &apos;&quot;Arena&quot;</a>`,
        rest: `<span class="fp-search-result-creator" data-kind="author">Ruby Studio</span>
<div class="fp-search-result-info" data-kind="info">Flash game - <span>Sports - Motor cross</span></div>`,
      }),
    );
    expect(game).toEqual({
      uuid,
      title: `Bike Mania '"Arena"`,
      developer: "Ruby Studio",
      platform: "Flash",
      tags: ["Sports", "Motor cross"],
      logoUrl: `/api/games/${uuid}/logo`,
      potentiallyCompatible: true,
    });
    expect(
      parseSearchResults(
        result({
          rest: '<div class="fp-search-result-info">HTML5 game - Puzzle</div>',
        }),
      )[0].potentiallyCompatible,
    ).toBeFalse();
  });

  test("skips results without a title or with a malformed ID", () => {
    expect(
      parseSearchResults(
        [
          result({ title: '<a href="/view?id=ID">No title class</a>' }),
          result({ id: "-".repeat(36) }),
        ].join(""),
      ),
    ).toEqual([]);
  });

  test("never reads markup after the list of results", () => {
    const html = `<div class="results">
  ${result({})}
  </div>
  <div class="fp-search-navigation"><span class="fp-search-result-creator">by Page Footer</span></div>`;
    expect(parseSearchResults(html)[0].developer).toBe("");
  });
});

describe("catalog game details", () => {
  const zip = `https://download.unstable.life/gib-roms/Games/${uuid}-1651457108151.zip`;
  const legacyServer =
    "https://infinity.unstable.life/Flashpoint/Legacy/htdocs";
  const page = ({
    zipUrl = zip,
    legacy = legacyServer,
    launch = "http://localflash/bike/game.swf",
    library = "Games",
    platform = "Flash",
    status = "Playable",
    application = "FPSoftware\\Flash\\Flash Player.exe",
    extra = "",
  } = {}) => `
<div class="header-large">Bike Mania Arena</div>
<div DATA-GAME-ZIP="${zipUrl}" data-legacy-server="${legacy}" data-launch-command="${launch}"></div>
<div class="row">
  <div class="field">Developer:</div>
  <div class="value">Flash Games 247</div>
</div>
<div class="row"><div class="field">Source:</div><div class="value">https://games.example/bike</div></div>
<div class="row"><div class="field">Library:</div><div class="value">${library}</div></div>
<div class="row"><div class="field">Platform:</div><div class="value">${platform}</div></div>
<div class="row"><div class="field">Status:</div><div class="value">${status}</div></div>
<div class="row">
  <div class="field">Tags:</div>
  <div class="value">
    <ul><li>Motor cross</li><li>Racing</li></ul>
  </div>
</div>
<div class="row"><div class="field">Application Path:</div><div class="value">${application}</div></div>
${extra}`;
  const details = (html: string, id = uuid) =>
    parseGameDetails(html, "https://xp.example", id);

  test("reads every field of a full page", () => {
    expect(details(page(), uuid.toUpperCase())).toEqual({
      uuid,
      title: "Bike Mania Arena",
      developer: "Flash Games 247",
      sourceUrl: "https://games.example/bike",
      library: "Games",
      platform: "Flash",
      status: "Playable",
      applicationPath: "FPSoftware\\Flash\\Flash Player.exe",
      launchCommand: "http://localflash/bike/game.swf",
      tags: ["Motor cross", "Racing"],
      logoUrl: `https://xp.example/api/games/${uuid}/logo`,
      downloadUrl: `https://xp.example/api/games/${uuid}/download`,
      packageType: "gamezip",
      legacyFallback: true,
      compatible: true,
      incompatibleReason: null,
      upstreamUrl: `https://flashpointarchive.org/view?id=${uuid}`,
      gameZipUrl: zip,
      legacyServerUrl: legacyServer,
    });
  });

  test("fills missing fields with empty values", () => {
    expect(details("")).toMatchObject({
      developer: "",
      sourceUrl: "",
      launchCommand: "",
      tags: [],
      incompatibleReason: "This entry is not a playable Flash game.",
    });
  });

  test("keeps colons that do not end a field label", () => {
    expect(
      details(
        '<div class="row"><div class="field">:Platform</div><div class="value">Flash</div></div>',
      ).platform,
    ).toBe("");
  });

  test("rejects IDs with extra characters", () => {
    for (const id of [`0${uuid}`, `${uuid}0`])
      expect(() => details(page(), id)).toThrow("Invalid game UUID");
  });

  test("accepts only Flash games from the games library that play", () => {
    for (const html of [
      page({ library: "Theatre" }),
      page({ status: "Not Working" }),
      page({ application: "FPSoftware\\Java\\java.exe" }),
      page({ launch: "http://localflash/bike/game.swfx" }),
    ])
      expect(details(html).incompatibleReason).toBe(
        "This entry is not a playable Flash game.",
      );
    for (const html of [
      page({ application: "FPSoftware\\flashplayer.exe" }),
      page({ launch: "http://localflash/bike/game.swf?level=2" }),
      page({ launch: "http://localflash/bike/game.swf#start" }),
    ])
      expect(details(html).compatible).toBeTrue();
  });

  test("checks the origin and path of GameZIP URLs", () => {
    const upper = zip.replace(uuid, uuid.toUpperCase());
    expect(details(page({ zipUrl: upper })).gameZipUrl).toBe(upper);
    for (const zipUrl of [
      zip.replace(
        "https://download.unstable.life",
        "https://untrusted.example",
      ),
      "not a url",
    ]) {
      const result = details(page({ zipUrl, legacy: "" }));
      expect(result.gameZipUrl).toBeNull();
      expect(result.compatible).toBe(false);
      expect(result.incompatibleReason).toBe(
        "This entry does not have supported Flashpoint game data.",
      );
    }
  });

  test("accepts the Legacy server with trailing slashes", () => {
    expect(
      details(page({ zipUrl: "", legacy: `${legacyServer}//` })),
    ).toMatchObject({ packageType: "legacy", legacyServerUrl: legacyServer });
  });

  test("limits Legacy paths to content/ and 2048 characters", () => {
    const path = (length: number) =>
      `content/host/${"a".repeat(length - "content/host/".length)}`;
    expect(legacyAssetUrl(path(2048))).toEndWith("a".repeat(2035));
    for (const invalid of [path(2049), "other/host/file"])
      expect(() => legacyAssetUrl(invalid)).toThrow(
        "Invalid Legacy asset path.",
      );
  });
});

describe("catalog responses", () => {
  const zip = `https://download.unstable.life/gib-roms/Games/${uuid}-1651457108151.zip`;
  const legacyHtml = detailsHtml.replace(
    /data-game-zip="[^"]+"/,
    'data-game-zip=""',
  );
  type Call = [string, RequestInit | undefined];
  const handle = async (
    path: string,
    upstream: (url: string) => Response | Promise<Response>,
    method = "GET",
  ) => {
    const calls: Call[] = [];
    const response = await handleCatalogRequest(
      new Request(`https://xp.example${path}`, { method }),
      async (input, init) => {
        calls.push([String(input), init]);
        return upstream(String(input));
      },
    );
    return { calls, response };
  };
  const userAgent = { headers: { "User-Agent": "Astro-XP-Catalog/1.0" } };
  const page = (html: string) => (url: string) =>
    url.includes("?id=") ? new Response(html) : new Response("bytes");

  test("search trims the query and sends it to Flashpoint", async () => {
    const { calls, response } = await handle(
      "/api/games//?q=%20bike%20mania%20",
      () => new Response(searchHtml),
    );
    expect(calls).toEqual([
      ["https://flashpointarchive.org/search?query=bike+mania", userAgent],
    ]);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("public, max-age=900");
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
  });

  test("search accepts 1 to 100 characters after trimming", async () => {
    expect(
      (await handle(`/api/games?q=${"a".repeat(100)}`, () => new Response("")))
        .response.status,
    ).toBe(200);
    for (const query of ["%20%20", "a".repeat(101)]) {
      const { calls, response } = await handle(
        `/api/games?q=${query}`,
        () => new Response(""),
      );
      expect(calls).toEqual([]);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Enter a search between 1 and 100 characters.",
      });
    }
  });

  test("explains rejected methods, routes and games", async () => {
    const options = await handle("/api/games", page(""), "OPTIONS");
    expect(options.response.headers.get("access-control-allow-headers")).toBe(
      "Content-Type",
    );
    expect(options.response.headers.get("access-control-allow-origin")).toBe(
      "*",
    );
    const post = await handle("/api/games", page(""), "POST");
    expect(await post.response.json()).toEqual({
      error: "Method not allowed.",
    });
    for (const path of [
      `/x/api/games/${uuid}`,
      `/api/games/${uuid}/other`,
      "/",
    ]) {
      const { calls, response } = await handle(path, page(detailsHtml));
      expect(calls).toEqual([]);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found." });
    }
    const incompatible = await handle(
      `/api/games/${uuid}/download`,
      page(detailsHtml.replace(">Flash<", ">Java<")),
    );
    expect(await incompatible.response.json()).toEqual({
      error: "This entry is not a playable Flash game.",
    });
    const noAssets = await handle(
      `/api/games/${uuid}/asset?path=content/localflash/a.swf`,
      page(detailsHtml.replace(">Flash<", ">Java<")),
    );
    expect(await noAssets.response.json()).toEqual({
      error: "Legacy assets are not available for this game.",
    });
  });

  test("asks the player and image servers by game ID", async () => {
    const details = await handle(`/api/games/${uuid}`, page(detailsHtml));
    expect(details.calls).toEqual([
      [`https://ooooooooo.ooo/?id=${uuid}`, userAgent],
    ]);
    const logo = await handle(`/api/games/${uuid}/logo`, page(detailsHtml));
    expect(logo.calls[0][0]).toBe(
      `https://infinity.unstable.life/images/Logos/a2/fb/${uuid}.png?type=jpg`,
    );
    expect(logo.response.headers.get("etag")).toBeNull();
    expect(logo.response.headers.get("last-modified")).toBeNull();
  });

  test("GameZIP downloads fetch the ZIP and have no size limit", async () => {
    const { calls, response } = await handle(
      `/api/games/${uuid}/download`,
      (url) =>
        url.includes("?id=")
          ? new Response(
              detailsHtml.replace(
                /data-launch-command="[^"]+"/,
                'data-launch-command="game.swf"',
              ),
            )
          : new Response("zip", {
              headers: { "content-length": String(1024 ** 3) },
            }),
    );
    expect(calls.at(-1)).toEqual([zip, userAgent]);
    expect(response.status).toBe(200);
  });

  test("Legacy downloads fetch the launch file", async () => {
    const { calls } = await handle(
      `/api/games/${uuid}/download`,
      page(legacyHtml),
    );
    expect(calls.at(-1)).toEqual([
      "https://infinity.unstable.life/Flashpoint/Legacy/htdocs/localflash/bikemaniaarena1/bike-mania-arena-1.swf",
      userAgent,
    ]);
  });

  test("Legacy assets with a length are plain bytes up to 64 MiB", async () => {
    const { calls, response } = await handle(
      `/api/games/${uuid}/asset?path=content/localflash/page.html`,
      (url) =>
        url.includes("?id=")
          ? new Response(legacyHtml)
          : new Response("<script></script>", {
              headers: {
                "content-length": String(64 * 1024 * 1024),
                "content-type": "text/html",
              },
            }),
    );
    expect(calls.at(-1)?.[1]).toEqual(userAgent);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
  });

  test("Legacy assets without a length stream up to 64 MiB", async () => {
    const chunk = new Uint8Array(16 * 1024 * 1024);
    let sent = 0;
    const { response } = await handle(
      `/api/games/${uuid}/asset?path=content/localflash/big.bin`,
      (url) =>
        url.includes("?id=")
          ? new Response(legacyHtml)
          : new Response(
              new ReadableStream({
                pull(controller) {
                  controller.enqueue(chunk);
                  sent += 1;
                  if (sent === 4) controller.close();
                },
              }),
            ),
    );
    expect((await response.arrayBuffer()).byteLength).toBe(64 * 1024 * 1024);
  });
});
