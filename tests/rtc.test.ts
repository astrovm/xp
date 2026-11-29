import { describe, expect, test } from "bun:test";

import { type RtcFetcher, handleRtcRequest } from "../rtc/rtc";
import catalogWorker from "../worker/catalog-worker";

const upstreamServers = [
  {
    domain: "rtc.example",
    traffic: { dailyBytes: 123 },
    iceservers: [
      { urls: ["stun:rtc.example:3478"] },
      {
        urls: ["turn:rtc.example:3478?transport=tcp"],
        username: "temporary-user",
        credential: "temporary-password",
      },
    ],
  },
];

describe("RTC server proxy", () => {
  test("returns only fresh ICE configuration without caching metadata", async () => {
    const response = await handleRtcRequest(
      new Request("https://xp.example/api/rtc"),
      async () => Response.json(upstreamServers),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      iceServers: upstreamServers[0].iceservers,
    });
  });

  test("rejects unsupported methods and invalid upstream responses", async () => {
    expect(
      (
        await handleRtcRequest(
          new Request("https://xp.example/api/rtc", { method: "POST" }),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await handleRtcRequest(
          new Request("https://xp.example/api/rtc"),
          async () => Response.json([]),
        )
      ).status,
    ).toBe(502);
  });

  test("routes the Worker endpoint to the RTC proxy", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        Response.json(upstreamServers)) as unknown as typeof fetch;
      const response = await catalogWorker.fetch(
        new Request("https://xp.example/api/rtc"),
      );
      expect(response.status).toBe(200);
      expect((await response.json()).iceServers).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("RTC server proxy edge cases", () => {
  const request = (method = "GET") =>
    new Request("https://xp.example/api/rtc", { method });

  test("filters malformed regions and servers and answers HEAD without a body", async () => {
    const response = await handleRtcRequest(request("HEAD"), async () =>
      Response.json([
        null,
        "region",
        { iceservers: "none" },
        { iceservers: [null, { urls: 42 }, { urls: "stun:ok.example" }] },
      ]),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  test("reports unavailable upstreams, invalid payloads, and network failures", async () => {
    for (const fetcher of [
      async () => new Response("down", { status: 503 }),
      async () => Response.json({ iceservers: [] }),
      async () => {
        throw new Error("offline");
      },
    ])
      expect((await handleRtcRequest(request(), fetcher)).status).toBe(502);
  });
});

describe("RTC server proxy responses", () => {
  const request = (method = "GET") =>
    new Request("https://xp.example/api/rtc", { method });

  test("asks the dos.zone server list for fresh JSON", async () => {
    const calls: [unknown, RequestInit | undefined][] = [];
    const response = await handleRtcRequest(request(), async (input, init) => {
      calls.push([input, init]);
      return Response.json(upstreamServers);
    });
    expect(calls).toEqual([
      [
        "https://cloud.dos.zone/rtc/servers",
        { cache: "no-store", headers: { Accept: "application/json" } },
      ],
    ]);
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
  });

  test("keeps only servers whose urls are a string or a list of strings", async () => {
    const response = await handleRtcRequest(request(), async () =>
      Response.json([
        null,
        "region",
        { iceservers: "none" },
        {
          iceservers: [
            null,
            "server",
            { urls: 42 },
            { urls: [42] },
            { urls: ["stun:mixed.example", 42] },
            { urls: "stun:one.example" },
            { urls: ["stun:two.example", "turn:two.example"] },
          ],
        },
      ]),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      iceServers: [
        { urls: "stun:one.example" },
        { urls: ["stun:two.example", "turn:two.example"] },
      ],
    });
  });

  test("explains each failure in an uncached response", async () => {
    const cases: [string, RtcFetcher | undefined, number, string][] = [
      ["POST", undefined, 405, "Method not allowed."],
      [
        "GET",
        async () => Response.json(upstreamServers, { status: 503 }),
        502,
        "RTC service unavailable.",
      ],
      [
        "GET",
        async () => Response.json([]),
        502,
        "RTC service returned no servers.",
      ],
      [
        "GET",
        async () => {
          throw new Error("offline");
        },
        502,
        "RTC service unavailable.",
      ],
    ];
    for (const [method, fetcher, status, body] of cases) {
      const response = await handleRtcRequest(request(method), fetcher);
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(body);
      if (status === 405)
        expect(response.headers.get("allow")).toBe("GET, HEAD");
      else expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});
