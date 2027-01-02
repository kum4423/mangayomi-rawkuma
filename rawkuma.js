const mangayomiSources = [{
    "name": "Rawkuma",
    "lang": "ja",
    "baseUrl": "https://rawkuma.net",
    "apiUrl": "",
    "iconUrl": "https://www.google.com/s2/favicons?sz=128&domain=https://rawkuma.net",
    "typeSource": "single",
    "itemType": 0,
    "isManga": true,
    "isNsfw": true,
    "version": "3.5.0",
    "dateFormat": "",
    "dateFormatLocale": ""
}];

const DEBUG = false;
const DEBUG_FILTERS = false;

class DefaultExtension extends MProvider {
    constructor() { super(); this.client = new Client(); }

    getHeaders(url) {
        return {
            "Referer": `${this.source.baseUrl}/`,
            "Accept": "application/json",
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin"
        };
    }

    getImageHeaders(url) {
        return {
            "Referer": `${this.source.baseUrl}/`,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            "Sec-Fetch-Dest": "image",
            "Sec-Fetch-Mode": "no-cors",
            "Sec-Fetch-Site": "cross-site"
        };
    }

    absoluteUrl(url) {
        return url.startsWith("http") ? url : `${this.source.baseUrl}/${url.replace(/^\//, "")}`;
    }

    async fetchJson(url) {
        const res = await this.client.get(url, this.getHeaders(url));
        if (DEBUG) {
            throw new Error(`DEBUG ${url} status=${res.statusCode} bodyLen=${(res.body || "").length} snippet=${JSON.stringify((res.body || "").slice(0, 400))}`);
        }
        try { return JSON.parse(res.body); } catch (_) { return {}; }
    }

    // ---- Listing via /api/v1/series ----
    async listSeries(page, params = {}) {
        const limit = params.limit || 20;
        const sort = params.orderby || "updated";
        const order = params.order || "desc";
        const url = `${this.source.baseUrl}/api/v1/series?sort=${sort}&order=${order}&page=${page}&limit=${limit}`;
        const json = await this.fetchJson(url);
        const data = json.data || [];
        const list = data.map(it => ({
            name: it.title || "",
            imageUrl: it.coverUrl || "",
            link: `${this.source.baseUrl}/series/${it.slug}`
        })).filter(x => x.name && x.link);
        return { list, hasNextPage: list.length >= limit };
    }

    async getPopular(page) {
        const limit = 12;
        const url = `${this.source.baseUrl}/api/v1/series?sort=views&page=${page}&limit=${limit}`;
        const json = await this.fetchJson(url);
        const data = json.data || [];
        const list = data.map(it => ({
            name: it.title || "",
            imageUrl: it.coverUrl || "",
            link: `${this.source.baseUrl}/series/${it.slug}`
        })).filter(x => x.name && x.link);
        return { list, hasNextPage: list.length >= limit };
    }

    async getLatestUpdates(page) {
        return this.listSeries(page, { orderby: "updated", order: "desc" });
    }

    // ---- Search via /api/v1/search ----
    async searchApi(page, params = {}) {
        const limit = 50;
        const offset = (page - 1) * limit;
        const query = params.query || "";
        const url = `${this.source.baseUrl}/api/v1/search?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`;
        const json = await this.fetchJson(url);
        const data = json.data || [];
        const list = data.map(it => ({
            name: it.title || "",
            imageUrl: it.coverUrl || "",
            link: `${this.source.baseUrl}/series/${it.slug}`
        })).filter(x => x.name && x.link);
        return { list, hasNextPage: list.length >= limit };
    }

    async search(query, page, filters) {
        if (DEBUG_FILTERS) {
            throw new Error(`DEBUG search() called with query=${JSON.stringify(query)} page=${page} filters=${JSON.stringify(filters)}`);
        }
        return this.searchApi(page, { query });
    }

    getFilterList() {
        return [];
    }

    statusCode(status) {
        return ({ "ongoing": 0, "completed": 1, "complete": 1, "hiatus": 2, "canceled": 3, "cancelled": 3 })[(status || "").toLowerCase()] ?? 5;
    }

    // ---- Series detail ----
    async getDetail(url) {
        const mangaUrl = this.absoluteUrl(url).split("?")[0].replace(/\/+$/, "");
        let slug = "";
        const sIdx = mangaUrl.indexOf("/series/");
        const mIdx = mangaUrl.indexOf("/manga/");
        if (sIdx >= 0) {
            slug = mangaUrl.slice(sIdx + "/series/".length).split("/")[0];
        } else if (mIdx >= 0) {
            slug = mangaUrl.slice(mIdx + "/manga/".length).split("/")[0];
        }
        if (!slug) return { imageUrl: "", description: "", author: "", genre: [], status: 5, chapters: [] };

        const seriesApi = `${this.source.baseUrl}/api/v1/series/${encodeURIComponent(slug)}`;
        const chaptersApi = `${this.source.baseUrl}/api/v1/series/${encodeURIComponent(slug)}/chapters?view=index`;

        const [seriesJson, chaptersJson] = await Promise.all([
            this.fetchJson(seriesApi),
            this.fetchJson(chaptersApi)
        ]);

        const series = seriesJson.data || {};
        let chaptersData = [];
        if (Array.isArray(chaptersJson.data)) {
            chaptersData = chaptersJson.data;
        } else if (chaptersJson.data && Array.isArray(chaptersJson.data.chapters)) {
            chaptersData = chaptersJson.data.chapters;
        } else if (Array.isArray(chaptersJson.chapters)) {
            chaptersData = chaptersJson.chapters;
        }

        const chapters = chaptersData.map(ch => {
            const num = ch.number ?? ch.chapterNumber ?? ch.chapter ?? ch.id;
            return {
                name: `Chapter ${num}`,
                url: this.absoluteUrl(`/series/${slug}/chapter/${num}`),
                dateUpload: ch.publishedAt ? String(new Date(ch.publishedAt).valueOf()) : null
            };
        }).filter(c => c.name && c.url);

        let coverUrl = series.coverUrl || "";
        if (!coverUrl) {
            const res = await this.client.get(mangaUrl, this.getHeaders(mangaUrl));
            const doc = new Document(res.body);
            coverUrl = doc.selectFirst("img.wp-post-image")?.getSrc
                || doc.selectFirst("meta[property='og:image']")?.attr("content")
                || "";
        }

        return {
            imageUrl: coverUrl,
            description: series.synopsis || "",
            author: (series.authors || []).map(a => a.name).join(", "),
            genre: (series.genres || []).map(g => g.name),
            status: this.statusCode(series.status),
            chapters
        };
    }

    // ---- Chapter pages via /api/v1/series/{slug}/chapters/{number} ----
    async getPageList(url) {
        const rawUrl = this.absoluteUrl(url).split("?")[0].replace(/\/+$/, "");
        let slug = null, number = null;

        const newMatch = rawUrl.match(/\/series\/([^/]+)\/chapter\/([^/]+)$/);
        if (newMatch) {
            slug = newMatch[1];
            number = newMatch[2];
        }

        if (!slug || !number) {
            const oldMatch = rawUrl.match(/\/(?:manga|series)\/([^/]+)\/chapter-([0-9.]+?)(?:\.\d+)?$/);
            if (oldMatch) {
                slug = oldMatch[1];
                number = oldMatch[2];
            }
        }

        if (slug && number) {
            const apiUrl = `${this.source.baseUrl}/api/v1/series/${encodeURIComponent(slug)}/chapters/${encodeURIComponent(number)}`;
            const json = await this.fetchJson(apiUrl);
            const images = json?.data?.images;
            if (Array.isArray(images) && images.length) {
                const sorted = images.slice().sort((a, b) => (a.imageIndex ?? 0) - (b.imageIndex ?? 0));
                return sorted
                    .filter(img => img && img.url)
                    .map(img => ({ url: img.url, headers: this.getImageHeaders(img.url) }));
            }
        }

        const res = await this.client.get(rawUrl, this.getHeaders(rawUrl));
        const pages = [];
        for (const image of new Document(res.body).select("img")) {
            const imageUrl = image.getSrc || image.attr("data-src") || image.attr("data-lazy-src");
            if (imageUrl && (
                imageUrl.includes("cdn.rawkuma.com/") ||
                imageUrl.includes("kuma.kyut.dev/") ||
                imageUrl.includes("rcdn.kyut.dev/")
            )) {
                pages.push({ url: imageUrl, headers: this.getImageHeaders(imageUrl) });
            }
        }
        return pages;
    }
}
