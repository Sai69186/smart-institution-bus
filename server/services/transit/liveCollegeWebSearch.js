/**
 * liveCollegeWebSearch.js
 * Real-time Live Web & Browser Intelligence Engine for Colleges/Universities.
 * Fetches verified live data from:
 * 1. OpenStreetMap Nominatim (Live GPS, Physical Address, City, State, Postcode)
 * 2. Hipolabs Global University Registry (Official Domains, Websites, Country)
 * 3. Wikipedia OpenSearch API (Official Name, Affiliations, Summary)
 */

/**
 * Fetch real-time web intelligence for any institution query
 * @param {string} collegeQuery - e.g. "Vignan University", "Stanford", "IIT Madras", "Andhra University"
 * @returns {Promise<object>}
 */
async function fetchLiveCollegeData(collegeQuery) {
  if (!collegeQuery || typeof collegeQuery !== 'string') {
    return { foundOnline: false, query: collegeQuery };
  }

  // Clean query — remove prefixes like "add", "onboard", "create", "register"
  const cleanQuery = collegeQuery
    .replace(/^(add|create|onboard|register|please add|setup)\s+/i, '')
    .split(/[\n,\.]/)[0]
    .trim();

  const results = {
    query: cleanQuery,
    foundOnline: false,
    name: cleanQuery,
    officialName: null,
    domain: null,
    website: null,
    address: null,
    city: null,
    state: null,
    country: null,
    lat: null,
    lng: null,
    wikipediaSummary: null,
    sources: [],
  };

  try {
    // ── 1. OpenStreetMap Nominatim Live Geocoding & Address Lookup ─────────────
    const nominatimPromise = (async () => {
      const searchAttempts = [
        `${cleanQuery}, India`,
        cleanQuery,
      ].filter(Boolean);

      const queryTokens = cleanQuery.toLowerCase().split(/\s+/).filter(w => w.length > 2);

      for (const q of searchAttempts) {
        try {
          const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&addressdetails=1&limit=5`;
          const res = await fetch(nominatimUrl, {
            headers: {
              'User-Agent': 'SmartInstitutionBus-Research/2.0 (web-intelligence-agent)',
              'Accept-Language': 'en',
            },
          });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data) && data.length > 0) {
              // Prefer actual educational institution results matching query tokens
              const scored = data
                .map(item => {
                  const text = `${item.name || ''} ${item.display_name || ''}`.toLowerCase();
                  const tokenHits = queryTokens.filter(t => text.includes(t)).length;
                  const isEdu = item.class === 'amenity' && /university|college|school/.test(item.type || '');
                  return { item, score: tokenHits * 2 + (isEdu ? 3 : 0) };
                })
                .sort((a, b) => b.score - a.score);
              if (scored[0].score > 0) return scored[0].item;
            }
          }
        } catch (e) {
          // try next
        }
      }
      return null;
    })();

    // ── 2. Hipolabs Global University Registry ───────────────────────────────
    const hipoPromise = (async () => {
      try {
        // Extract first significant words
        const searchWord = cleanQuery.split(' ')[0];
        const hipoUrl = `http://universities.hipolabs.com/search?name=${encodeURIComponent(searchWord)}`;
        const res = await fetch(hipoUrl);
        if (!res.ok) return null;
        const list = await res.json();
        if (Array.isArray(list) && list.length > 0) {
          // Find best match in list
          const match = list.find(item =>
            cleanQuery.toLowerCase().includes(item.name.toLowerCase()) ||
            item.name.toLowerCase().includes(cleanQuery.toLowerCase())
          ) || list[0];
          return match;
        }
        return null;
      } catch (e) {
        return null;
      }
    })();

    // ── 3. Wikipedia Search ──────────────────────────────────────────────────
    const wikiPromise = (async () => {
      try {
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&utf8=1`;
        const res = await fetch(wikiUrl, {
          headers: { 'User-Agent': 'SmartInstitutionBus/2.0 (Wikipedia-Data-Connector)' },
        });
        if (!res.ok) return null;
        const data = await res.json();
        const topResult = data.query?.search?.[0];
        if (topResult) {
          return {
            title: topResult.title,
            snippet: topResult.snippet ? topResult.snippet.replace(/<[^>]*>/g, '') : '',
          };
        }
        return null;
      } catch (e) {
        return null;
      }
    })();

    const [nominatimData, hipoData, wikiData] = await Promise.all([
      nominatimPromise,
      hipoPromise,
      wikiPromise,
    ]);

    // Consolidate Nominatim data
    if (nominatimData) {
      results.foundOnline = true;
      results.sources.push('OpenStreetMap');
      results.lat = parseFloat(nominatimData.lat);
      results.lng = parseFloat(nominatimData.lon);
      results.address = nominatimData.display_name;

      const addr = nominatimData.address || {};
      results.city = addr.city || addr.town || addr.municipality || addr.village || addr.county || addr.state_district || '';
      results.state = addr.state || '';
      results.country = addr.country || 'India';
      if (nominatimData.name) {
        results.officialName = nominatimData.name;
      }
    }

    // Consolidate Hipolabs data
    if (hipoData) {
      results.foundOnline = true;
      results.sources.push('Global University Registry');
      if (hipoData.name) results.officialName = results.officialName || hipoData.name;
      if (hipoData.domains && hipoData.domains.length > 0) {
        results.domain = hipoData.domains[0];
      }
      if (hipoData.web_pages && hipoData.web_pages.length > 0) {
        results.website = hipoData.web_pages[0];
      }
      if (hipoData.country && !results.country) {
        results.country = hipoData.country;
      }
    }

    // Consolidate Wikipedia data
    if (wikiData) {
      results.sources.push('Wikipedia Knowledge Graph');
      results.wikipediaSummary = wikiData.snippet;
      if (!results.officialName) {
        results.officialName = wikiData.title;
      }
    }

  } catch (err) {
    console.warn('[liveCollegeWebSearch] Web lookup warning:', err.message);
  }

  return results;
}

module.exports = {
  fetchLiveCollegeData,
};
