/*
 * NEXUS parser, card and Trending tests (real Chromium, SAMPLE XML written in this file; no live feeds).
 *
 *   npm run test:parser
 *
 * Proves: RSS 2.0, Atom and RDF (RSS 1.0) are read; every date field works; a story without a usable date is never given
 * the current time and never reaches a feed; cards show the feed's description and real Hacker News numbers only;
 * Trending ranks by how many independent publishers covered a story and says so, with a clear fallback.
 */
const path = require("path");
const { chromium } = require("playwright");
const { startServer } = require("./server");

const SITE = path.resolve(process.env.NEXUS_ROOT || path.join(__dirname, "..", "site"));
const T_NOW = Date.parse("2026-11-30T04:00:00Z");
const iso = min => new Date(T_NOW - min * 60000).toISOString();
const rfc = min => new Date(T_NOW - min * 60000).toUTCString();

let passed = 0, failed = 0;
async function check(name, fn) {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { failed++; console.log(`  ✗ ${name}\n      ${String(e.message).split("\n").join("\n      ")}`); }
}
const ok = (c, w) => { if (!c) throw new Error(w); };
const eq = (a, b, w) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${w}\n  got:    ${x}\n  wanted: ${y}`); };

/* ---- sample feeds ---- */
const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>t</title>
<item><title>RSS pubDate story</title><link>https://a.example/1</link><pubDate>${rfc(30)}</pubDate><description><![CDATA[<p>The <b>council</b> voted on the new plan after a long debate &amp; a recess.</p><img src="x.png" onerror="window.__pwned=1">]]></description></item>
<item><title>RSS dc date story</title><link>https://a.example/2</link><dc:date>${iso(40)}</dc:date></item>
<item><title>RSS no date story</title><link>https://a.example/3</link></item>
<item><title>RSS bad date story</title><link>https://a.example/4</link><pubDate>not a date</pubDate></item>
<item><title>RSS future story</title><link>https://a.example/5</link><pubDate>${new Date(Date.now() + 5 * 86400000).toUTCString()}</pubDate></item>
<item><title>RSS guid link story</title><guid isPermaLink="true">https://a.example/6</guid><pubDate>${rfc(50)}</pubDate></item>
<item><title>RSS content encoded story</title><link>https://a.example/7</link><pubDate>${rfc(60)}</pubDate><content:encoded><![CDATA[<div>Full text body that is long enough to be a summary.</div>]]></content:encoded></item>
<item><title>Same as description</title><link>https://a.example/8</link><pubDate>${rfc(70)}</pubDate><description>Same as description</description></item>
</channel></rss>`;
const ATOM = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>t</title>
<entry><title>Atom published story</title><link rel="alternate" href="https://b.example/1"/><link rel="replies" href="https://b.example/1/comments"/><published>${iso(20)}</published><updated>${iso(5)}</updated><summary type="html">&lt;p&gt;An Atom summary with &lt;i&gt;markup&lt;/i&gt; that should come out as plain text.&lt;/p&gt;</summary></entry>
<entry><title>Atom updated only story</title><link href="https://b.example/2"/><updated>${iso(35)}</updated><content type="text">Atom content used as the description of this entry.</content></entry>
<entry><title>Atom no date story</title><link href="https://b.example/3"/></entry>
<entry><title>Atom bad date story</title><link href="https://b.example/4"/><updated>yesterday-ish</updated></entry>
</feed>`;
const RDF = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel rdf:about="x"><title>t</title></channel>
<item rdf:about="https://c.example/1"><title>RDF dc date story</title><link>https://c.example/1</link><description>An RDF description that is long enough to be kept.</description><dc:date>${iso(15)}</dc:date></item>
<item rdf:about="https://c.example/2"><title>RDF no date story</title><link>https://c.example/2</link></item>
</rdf:RDF>`;

(async () => {
    console.log("\nNEXUS parser, cards and Trending | real Chromium, SAMPLE XML | site:", SITE, "\n");
    const browser = await chromium.launch();
    const { server, url: base } = await startServer(SITE);
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(T_NOW);
    await ctx.route("**/*", r => { const u = r.request().url(); return u.startsWith(base) ? r.continue() : r.abort(); });
    await page.goto(base + "/index.html");
    const parse = (xml, topic = "") => page.evaluate(([x, t]) => window.Nexus.newsSources.parseRSS(x, "Sample", t), [xml, topic]);
    const trend = (stories, limit) => page.evaluate(([s, l]) => window.Nexus.trending.findTrending(s, l), [stories, limit]);

    console.log("Parser:");
    await check("RSS 2.0: pubDate and dc:date are read; no date / unreadable date / far-future date -> the story is left out; a URL guid works as the link", async () => {
        const got = await parse(RSS);
        eq(got.map(s => s.title), ["RSS pubDate story", "RSS dc date story", "RSS guid link story", "RSS content encoded story", "Same as description"], "stories kept");
        eq(got.map(s => Math.round((T_NOW / 1000 - s.time) / 60)), [30, 40, 50, 60, 70], "times (minutes ago)");
        ok(got.every(s => s.time > 0), "no story has a made-up time");
        eq(got[2].url, "https://a.example/6", "guid used as the link");
    });

    await check("Atom: entries, alternate link (not the 'replies' link), published before updated, updated alone is enough, no date -> left out", async () => {
        const got = await parse(ATOM);
        eq(got.map(s => s.title), ["Atom published story", "Atom updated only story"], "stories kept");
        eq(got.map(s => s.url), ["https://b.example/1", "https://b.example/2"], "links");
        eq(got.map(s => Math.round((T_NOW / 1000 - s.time) / 60)), [20, 35], "published wins over updated");
    });

    await check("RDF (RSS 1.0): items sit beside the channel, dates come from dc:date, undated items are left out", async () => {
        const got = await parse(RDF);
        eq(got.map(s => s.title), ["RDF dc date story"], "stories");
        eq(Math.round((T_NOW / 1000 - got[0].time) / 60), 15, "dc:date");
    });

    await check("descriptions: markup is removed and entities decoded; Atom summary/content and content:encoded are used; a description that repeats the title is dropped; nothing in it runs", async () => {
        const rss = await parse(RSS), atom = await parse(ATOM), rdf = await parse(RDF);
        eq(rss[0].summary, "The council voted on the new plan after a long debate & a recess.", "RSS description");
        eq(rss[1].summary, "", "no description -> empty, nothing invented");
        eq(rss[3].summary, "Full text body that is long enough to be a summary.", "content:encoded");
        eq(rss[4].summary, "", "same as the title -> dropped");
        eq(atom[0].summary, "An Atom summary with markup that should come out as plain text.", "Atom summary");
        eq(atom[1].summary, "Atom content used as the description of this entry.", "Atom content");
        eq(rdf[0].summary, "An RDF description that is long enough to be kept.", "RDF description");
        ok(!(await page.evaluate(() => window.__pwned)), "markup in a description did not run");
        const long = await parse(RSS.replace("The <b>council</b> voted", "x ".repeat(400) + "The <b>council</b> voted"));
        ok(long[0].summary.length <= 241 && long[0].summary.endsWith("…"), "long descriptions are shortened: " + long[0].summary.length);
    });

    await check("not a feed is still refused (HTML page, JSON, broken XML), exactly as before", async () => {
        for (const bad of ["<html><body>Blocked</body></html>", '{"error":"x"}', "<rss><channel>"]) {
            const err = await page.evaluate(x => { try { window.Nexus.newsSources.parseRSS(x, "S"); return ""; } catch (e) { return e.message; } }, bad);
            ok(/Invalid RSS|Not an RSS feed/.test(err), "should refuse: " + bad);
        }
    });

    await check("no made-up times anywhere: createStory without a time gives 0 (undated), and an undated story is outside the 7-day rule", async () => {
        const r = await page.evaluate(() => {
            const s = window.Nexus.newsSources.createStory("T", "https://x.example", "S", undefined, "id");
            return { time: s.time, recent: Date.now() - s.time * 1000 <= 7 * 86400000 };
        });
        eq(r, { time: 0, recent: false }, "undated story");
    });

    console.log("\nTrending:");
    const mk = (title, url, source, ageMin) => ({ id: "rss-" + url, title, url, source, time: T_NOW / 1000 - ageMin * 60, by: "News Desk", score: 0, descendants: 0, topic: "" });
    const W = [
        mk("Prime minister announces new climate plan for coastal cities", "https://www.bbc.co.uk/n/1", "BBC News", 30),
        mk("New climate plan for coastal cities announced by prime minister", "https://www.nytimes.com/2026/a", "NYT Business", 90),
        mk("Prime minister unveils climate plan to protect coastal cities", "https://www.theguardian.com/b", "The Guardian World", 20),
        mk("Prime minister climate plan coastal cities reaction", "https://www.bbc.com/n/2", "BBC Politics", 10),          // same publisher as BBC News
        mk("Local team wins the regional football final after extra time", "https://www.espn.com/x", "ESPN", 15),
        mk("Chip maker reports record quarterly profit on AI demand", "https://arstechnica.com/y", "Ars Technica", 25),
        mk("Chip maker reports record quarterly profit on AI demand", "https://www.bbc.co.uk/n/3", "BBC Technology", 5),   // same publisher pair? no: bbc + ars
        mk("Astronomers find water on a distant rocky planet", "https://www.nasa.gov/z", "NASA", 3 * 24 * 60),           // too far apart in time from the next
        mk("Astronomers find water on a distant rocky planet", "https://www.nature.com/q", "Nature", 10),
        mk("Chip maker reports record quarterly profit on AI demand", "https://x.example/undated", "Undated", 0)
    ];
    W[9].time = 0;

    await check("Trending groups stories about the same event from different publishers: most widely covered first; BBC News + BBC Politics count as ONE publisher; same-story-far-apart-in-time is not grouped; undated stories are ignored", async () => {
        const got = await trend(W);
        eq(got.map(s => s.coverage), [3, 2], "coverage numbers");
        eq(got[0].title, "Prime minister climate plan coastal cities reaction", "the newest story of the group represents it");
        eq(got[0].coveredBy.length, 3, "three publishers named");
        ok(got[0].coveredBy.includes("BBC News") || got[0].coveredBy.includes("BBC Politics"), "BBC named once");
        eq(got[0].coveredBy.filter(n => /BBC/.test(n)).length, 1, "BBC counted once");
        ok(!got.some(s => /Astronomers/.test(s.title)), "70 hours apart: not the same event");
        ok(!got.some(s => /football/.test(s.title)), "a story covered once is not trending");
        ok(!got.some(s => s.id === W[9].id), "undated story ignored");
    });

    await check("Trending never uses scores or any made-up number: a high Hacker News score alone does not make a story trending", async () => {
        const hn = [{ ...mk("Single source story about something unique nobody else covered", "https://z.example/1", "Hacker News", 5), id: "hn-1", score: 900, descendants: 400 }, ...W.slice(0, 3)];
        const got = await trend(hn);
        eq(got.map(s => s.coverage), [3], "only the multi-publisher story");
    });

    await check("limits and shape: respects the limit; results are copies carrying coverage; the originals are untouched", async () => {
        const got = await trend(W, 1);
        eq(got.length, 1, "limit");
        const orig = await page.evaluate(w => { window.Nexus.trending.findTrending(w); return w.some(s => "coverage" in s); }, W);
        eq(orig, false, "originals untouched");
    });

    await ctx.close();

    /* ---- the page: cards and the Trending view ---- */
    console.log("\nCards and the Trending view:");
    const FEEDS = (await require("fs").promises.readFile(path.join(SITE, "js", "news-sources.js"), "utf8"));
    const feedList = [...FEEDS.matchAll(/\{ name: "([^"]+)", url: "([^"]+)"(?:, topic: "([^"]*)")? \}/g)].map(m => ({ name: m[1], url: m[2] }));
    const byUrl = new Map(feedList.map(f => [f.url, f]));
    const item = (t, l, min, desc) => `<item><title>${t}</title><link>${l}</link><pubDate>${rfc(min)}</pubDate>${desc ? `<description>${desc}</description>` : ""}</item>`;
    const open = async (DATA, { personal = null } = {}) => {
        const c = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
        const p = await c.newPage();
        const errors = []; p.on("pageerror", e => errors.push(e.message));
        await p.clock.setFixedTime(T_NOW);
        await c.route("**/*", route => {
            const u = new URL(route.request().url());
            if (route.request().url().startsWith(base)) return route.continue();
            const cors = { "access-control-allow-origin": "*" };
            if (u.hostname === "fonts.googleapis.com") return route.fulfill({ contentType: "text/css", body: "" });
            if (u.hostname === "hacker-news.firebaseio.com") {
                if (u.pathname.endsWith("topstories.json")) return route.fulfill({ json: [111], headers: cors });
                return route.fulfill({ json: { id: 111, type: "story", by: "pg", score: 321, descendants: 77, title: "Show HN: a real HN story", url: "https://hn.example/a", time: Math.floor((T_NOW - 120000) / 1000) }, headers: cors });
            }
            if (u.hostname === "api.gdeltproject.org") return route.fulfill({ json: { articles: [] }, headers: cors });
            if (u.hostname === "api.allorigins.win") {
                const f = byUrl.get(u.searchParams.get("url"));
                const body = f && DATA[f.name] ? `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${DATA[f.name].join("")}</channel></rss>` : `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>`;
                return route.fulfill({ status: 200, headers: cors, contentType: "application/xml", body });
            }
            return route.abort();
        });
        if (personal) await c.addInitScript(i => { localStorage.setItem("nexusFeedMode", '"personal"'); localStorage.setItem("nexusInterests", JSON.stringify(i)); }, personal);
        await p.goto(base + "/index.html");
        await p.waitForFunction(() => window.Nexus && !window.Nexus.state.isLoading && !window.Nexus.state.personalLoading, null, { timeout: 60000 });
        await p.waitForFunction(() => !/Connecting/.test(document.getElementById("news-feed").textContent), null, { timeout: 60000 });
        return { c, p, errors };
    };
    const nav = (p, label) => p.click(`nav .nav-link:has-text("${label}")`);
    const cardsText = p => p.$$eval("#news-feed .news-card", cs => cs.map(c => ({ title: c.querySelector("h2").textContent.replace("↗", "").trim(), desc: c.querySelector(".news-description")?.textContent.trim() ?? null, meta: c.querySelector(".news-meta").textContent.replace(/\s+/g, " ").trim() })));
    const world = () => ({
        "BBC News": [item("Prime minister announces new climate plan for coastal cities", "https://www.bbc.co.uk/n/1", 30, "&lt;p&gt;A long plan with many parts for the coast.&lt;/p&gt;"), item("Only BBC story today about ferries running late", "https://www.bbc.co.uk/n/9", 20)],
        "NYT Business": [item("New climate plan for coastal cities announced by prime minister", "https://www.nytimes.com/a", 90)],
        "The Guardian": [item("Prime minister unveils climate plan to protect coastal cities", "https://www.theguardian.com/b", 20)],
        "ESPN": [item("Local team wins the regional football final after extra time", "https://www.espn.com/x", 15)]
    });

    let pg = await open(world());
    await check("RSS cards show the feed's description and NO 'Posted by News Desk · 0 points · 0 comments' line; a card with no description shows no filler", async () => {
        const cards = await cardsText(pg.p);
        ok(cards.length > 0, "cards");
        const rssText = (await pg.p.$$eval("#news-feed .news-card:not(:has(.news-actions a[href*='news.ycombinator']))", cs => cs.map(c => c.textContent))).join(" ");
        ok(rssText.length > 0 && !/News Desk|0 points|0 comments|Posted by/.test(rssText), "fake line still there");
        eq(cards.find(c => /announces new climate/.test(c.title)).desc, "A long plan with many parts for the coast.", "description shown");
        eq(cards.find(c => /ferries/.test(c.title)).desc, null, "no description, no paragraph");
    });

    await check("the genuine Hacker News story keeps its real author, points and comments", async () => {
        const cards = await pg.p.$$eval("#news-feed .news-card", cs => cs.map(c => c.querySelector(".news-description")?.textContent.replace(/\s+/g, " ").trim() ?? ""));
        ok(cards.includes("Posted by pg · 321 points · 77 comments"), "HN line: " + JSON.stringify(cards.filter(c => /points/.test(c))));
        eq(cards.filter(c => /points/.test(c)).length, 1, "only the HN story has points");
    });

    await check("Trending (Global): the story reported by 3 publishers comes first, tagged 'Covered by 3 sources' (names on hover); stories covered once are not listed; a note says what the list is; no fake numbers", async () => {
        await nav(pg.p, "Trending");
        const cards = await cardsText(pg.p);
        eq(cards.length, 1, "only the multi-publisher story");
        ok(/Covered by 3 sources/.test(cards[0].meta), cards[0].meta);
        ok(/reported by several independent publishers/.test(await pg.p.textContent("#news-feed")), "note");
        const title = await pg.p.getAttribute(".coverage-tag", "title");
        ok(/BBC News/.test(title) && /NYT Business/.test(title) && /The Guardian/.test(title), "names: " + title);
        ok(!/points|News Desk/.test(await pg.p.textContent("#news-feed")), "no invented numbers");
        await pg.p.locator("#news-feed .news-card .like-btn").first().click();
        ok(/Liked/.test(await pg.p.locator("#news-feed .news-card .like-btn").first().textContent()), "likes work on Trending cards");
        await nav(pg.p, "Home");
        ok((await cardsText(pg.p)).length > 1, "Home is unchanged");
        ok(!(await pg.p.locator(".coverage-tag").count()), "no coverage tags on Home");
        eq(pg.errors, [], "page errors");
    });
    await pg.c.close();

    await check("Trending without any multi-publisher story: the newest stories are shown and the page says so plainly (no pretending)", async () => {
        const w = world(); delete w["NYT Business"]; delete w["The Guardian"];
        const t = await open(w);
        await nav(t.p, "Trending");
        const text = await t.p.textContent("#news-feed");
        ok(/No story is being reported by several publishers right now, so these are simply the newest stories/.test(text), "fallback note");
        ok((await cardsText(t.p)).length > 1 && !(await t.p.locator(".coverage-tag").count()), "newest stories, no tags");
        await t.c.close();
    });

    await check("Trending in Personal looks only in the Personal collection (Politics here is not an interest, so the climate story is not trending; the Sports story is covered once)", async () => {
        const t = await open(world(), { personal: ["Sports"] });
        await nav(t.p, "Trending");
        const text = await t.p.textContent("#news-feed");
        ok(/No story is being reported by several publishers/.test(text), "fallback note in Personal");
        ok(!/climate/.test(text), "no unrelated story");
        await t.c.close();
    });

    await check("Trending is never empty-handed when the mode has no stories: the normal empty state shows, without a note", async () => {
        const t = await open({}, {});
        await nav(t.p, "Trending");
        ok(!/trending-note/.test(await t.p.innerHTML("#news-feed")) || (await t.p.locator(".news-card").count()) > 0, "note only with cards");
        await t.c.close();
    });

    server.close(); await browser.close();
    console.log(`\n${passed} passed, ${failed} FAILED\n`);
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
