/*
 * NEXUS trending: which stories are being reported by several independent publishers.
 * A story is "trending" only when at least two different publishers ran a story about the same event (similar headline
 * words, published within 48 hours of each other). Nothing is invented: there are no likes, views or scores here, only
 * how many publishers covered it. Pure functions, no dependency on the page. Registered as window.Nexus.trending.
 */
(function () {

const WINDOW_SECONDS = 48 * 60 * 60;   // coverage of one event is reported close together
const MIN_SHARED_WORDS = 3;            // two headlines need at least this many key words in common ...
const MIN_OVERLAP = 0.6;               // ... and that must be this share of the shorter headline's key words

const STOP_WORDS = new Set(("the and for are but not you all can had her was one our out has have been with this that from they will would there " +
    "their what about which when your said than them into just over also after before could should more most some such only other " +
    "says say new news how why who its his she him may might now off out too was were while where being these those then here today " +
    "live update updates latest report reports").split(" "));

// The publisher behind a story, from its web address (bbc.co.uk and bbc.com are both "bbc"), so that BBC News and
// BBC Sport do not count as two independent publishers.
function publisherOf(story) {
    try {
        const parts = new URL(story.url).hostname.toLowerCase().split(".");
        const generic = new Set(["co", "com", "org", "net", "gov", "ac"]);

        if (parts.length >= 3 && parts[parts.length - 1].length === 2 && generic.has(parts[parts.length - 2])) return parts[parts.length - 3];
        return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    } catch {
        return String(story.source || "").toLowerCase();
    }
}

function keyWords(title) {
    return new Set(
        String(title).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/)
            .filter(word => word.length >= 3 && !STOP_WORDS.has(word))
    );
}

function sameEvent(a, b) {
    if (a.publisher === b.publisher) return false;
    if (Math.abs(a.story.time - b.story.time) > WINDOW_SECONDS) return false;

    let shared = 0;
    for (const word of a.words) if (b.words.has(word)) shared++;

    return shared >= MIN_SHARED_WORDS && shared / Math.min(a.words.size, b.words.size) >= MIN_OVERLAP;
}

// Stories reported by two or more publishers, most widely covered first, then newest. Each result is a copy of the
// newest story of its group with `coverage` (number of publishers) and `coveredBy` (their names, newest first).
// Stories without a date are ignored.
function findTrending(stories, limit = 50) {
    const entries = stories
        .filter(story => story && story.time > 0 && story.title && story.url)
        .map(story => ({ story, publisher: publisherOf(story), words: keyWords(story.title) }))
        .filter(entry => entry.words.size >= MIN_SHARED_WORDS);

    const parent = entries.map((entry, index) => index);
    const root = index => { while (parent[index] !== index) index = parent[index] = parent[parent[index]]; return index; };

    for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
            if (sameEvent(entries[i], entries[j])) parent[root(i)] = root(j);
        }
    }

    const groups = new Map();
    entries.forEach((entry, index) => {
        const key = root(index);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry);
    });

    const result = [];

    for (const group of groups.values()) {
        const newestFirst = [...group].sort((a, b) => b.story.time - a.story.time);
        const byPublisher = new Map();
        newestFirst.forEach(entry => { if (!byPublisher.has(entry.publisher)) byPublisher.set(entry.publisher, entry.story.source); });

        if (byPublisher.size < 2) continue;

        result.push({ ...newestFirst[0].story, coverage: byPublisher.size, coveredBy: [...byPublisher.values()] });
    }

    return result
        .sort((a, b) => b.coverage - a.coverage || b.time - a.time)
        .slice(0, limit);
}

window.Nexus = window.Nexus || {};
window.Nexus.trending = { findTrending, publisherOf };

})();
