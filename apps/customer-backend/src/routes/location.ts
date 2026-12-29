import { Router } from "express";
import { requireAuth } from "../middleware/auth";

const router = Router();

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_MIN = 30;
const buckets = new Map<string, number[]>();

// Small coordinate cache (~10m precision) to conserve daily API quota
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const geocodeCache = new Map<string, { expiresAt: number; data: Record<string, unknown> }>();

function allowLookup(key: string): boolean {
  const now = Date.now();
  const list = (buckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= MAX_REQUESTS_PER_MIN) {
    buckets.set(key, list);
    return false;
  }
  list.push(now);
  buckets.set(key, list);
  return true;
}

function readGeocodeCache(cacheKey: string): Record<string, unknown> | null {
  const hit = geocodeCache.get(cacheKey);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    geocodeCache.delete(cacheKey);
    return null;
  }
  return hit.data;
}

function writeGeocodeCache(cacheKey: string, data: Record<string, unknown>) {
  if (geocodeCache.size > 1000) {
    const oldestKey = geocodeCache.keys().next().value;
    if (oldestKey) geocodeCache.delete(oldestKey);
  }
  geocodeCache.set(cacheKey, { expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS, data });
}

type NearbyPlace = {
  name: string;
  kind: string;
  street?: string;
};

type ReverseResult = {
  provider: string;
  provider_note?: string;
  house_number: string;
  building: string;
  road: string;
  neighbourhood: string;
  landmark: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  pincode_options: string[];
  country: string;
  country_code: string;
  address_line1: string;
  address_line2: string;
  formatted_address: string;
  nearby_places: NearbyPlace[];
};

function clean(v: string | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

function normalizePincode(raw: string, countryCode: string): string {
  const stripped = raw.replace(/\s+/g, "");
  if (countryCode.toUpperCase() === "IN") {
    return /^\d{6}$/.test(stripped) ? stripped : "";
  }
  return stripped;
}

function scoreGoogleResult(types: string[], components: Array<{ types: string[] }>): number {
  let score = 0;
  if (types.includes("subpremise")) score += 100;
  if (types.includes("premise")) score += 90;
  if (types.includes("street_address")) score += 80;
  if (types.includes("route")) score += 50;
  if (types.includes("neighborhood")) score += 30;
  if (types.includes("sublocality_level_2")) score += 25;
  if (types.includes("sublocality_level_1") || types.includes("sublocality")) score += 20;
  if (types.includes("locality")) score += 10;
  if (components.some((c) => c.types.includes("street_number"))) score += 40;
  if (components.some((c) => c.types.includes("postal_code"))) score += 15;
  return score;
}

/**
 * Google Maps Reverse Geocoding with multi-result precision ranking + PIN disambiguation.
 * Never exposes API key. Never picks a random nearby business as the residence.
 */
async function reverseWithGoogle(
  lat: number,
  lng: number,
  apiKey: string
): Promise<{ result: ReverseResult | null; note?: string }> {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("latlng", `${lat.toFixed(6)},${lng.toFixed(6)}`);
  url.searchParams.set("key", apiKey);
  url.searchParams.set("language", "en-IN");

  const response = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return { result: null, note: `google_http_${response.status}` };

  const payload = (await response.json()) as {
    status: string;
    error_message?: string;
    results?: Array<{
      types?: string[];
      formatted_address?: string;
      address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
    }>;
  };

  if (payload.status !== "OK" || !payload.results?.length) {
    return {
      result: null,
      note:
        payload.status === "REQUEST_DENIED"
          ? "Google Maps billing or API restriction is not enabled yet — using OpenStreetMap + Photon."
          : `google_status_${payload.status.toLowerCase()}`,
    };
  }

  // Rank all returned results by precision score (subpremise > premise > street_address > route > locality)
  const ranked = [...payload.results]
    .map((r) => ({
      r,
      score: scoreGoogleResult(r.types || [], r.address_components || []),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0].r;
  const byType = (resItem: typeof best, t: string) =>
    resItem.address_components?.find((c) => c.types.includes(t))?.long_name || "";
  const shortByType = (resItem: typeof best, t: string) =>
    resItem.address_components?.find((c) => c.types.includes(t))?.short_name || "";

  // Collect best available component across ranked results without mixing unrelated areas
  const pick = (types: string[]) => {
    for (const { r } of ranked) {
      for (const t of types) {
        const val = clean(byType(r, t));
        if (val) return val;
      }
    }
    return "";
  };

  const countryCode = clean(shortByType(best, "country")).toUpperCase() || "IN";
  const pinSet = new Set<string>();
  for (const { r } of ranked) {
    const p = normalizePincode(clean(byType(r, "postal_code")), countryCode);
    if (p) pinSet.add(p);
  }
  const pincodeOptions = Array.from(pinSet);

  const houseNumber = pick(["street_number"]);
  const subpremise = pick(["subpremise"]);
  const premise = pick(["premise"]);
  const building = [subpremise, premise].filter(Boolean).join(", ");
  const road = pick(["route"]);
  const neighbourhood = pick(["neighborhood", "sublocality_level_2", "sublocality_level_1", "sublocality"]);
  const city = pick(["locality", "administrative_area_level_3"]);
  const district = pick(["administrative_area_level_2"]);
  const state = pick(["administrative_area_level_1"]);
  const country = pick(["country"]);
  const pincode = pincodeOptions[0] || "";

  // Collect nearby premises/landmarks strictly as optional suggestions (never auto-selected as home)
  const nearbyPlaces: NearbyPlace[] = [];
  const seenNames = new Set<string>();
  for (const { r } of ranked.slice(1, 8)) {
    const name = clean(byType(r, "point_of_interest") || byType(r, "establishment") || byType(r, "premise"));
    if (name && !seenNames.has(name.toLowerCase())) {
      seenNames.add(name.toLowerCase());
      nearbyPlaces.push({
        name,
        kind: (r.types || [])[0]?.replace(/_/g, " ") || "place",
        street: clean(byType(r, "route")) || undefined,
      });
    }
  }

  return {
    result: {
      provider: "google_maps",
      house_number: houseNumber,
      building,
      road,
      neighbourhood,
      landmark: "",
      city,
      district,
      state,
      pincode,
      pincode_options: pincodeOptions,
      country,
      country_code: countryCode,
      address_line1: [building, houseNumber, road].filter(Boolean).join(", "),
      address_line2: neighbourhood,
      formatted_address: clean(best.formatted_address),
      nearby_places: nearbyPlaces.slice(0, 5),
    },
  };
}

type NominatimAddress = {
  house_number?: string;
  building?: string;
  apartment?: string;
  office?: string;
  shop?: string;
  road?: string;
  pedestrian?: string;
  residential?: string;
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  hamlet?: string;
  amenity?: string;
  tourism?: string;
  historic?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  city_district?: string;
  state_district?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
  country_code?: string;
};

type PhotonFeature = {
  properties?: {
    name?: string;
    housenumber?: string;
    street?: string;
    locality?: string;
    district?: string;
    county?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
    countrycode?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
  };
};

/**
 * Enhanced open fallback: queries OpenStreetMap Nominatim + Komoot Photon in parallel.
 * Nominatim gives authoritative administrative boundaries & wards; Photon gives nearby streets,
 * buildings, and landmarks that Nominatim zoom=18 omits.
 */
async function reverseWithOpenSources(lat: number, lng: number, note?: string): Promise<ReverseResult | null> {
  const nomUrl = new URL("https://nominatim.openstreetmap.org/reverse");
  nomUrl.searchParams.set("format", "jsonv2");
  nomUrl.searchParams.set("addressdetails", "1");
  nomUrl.searchParams.set("zoom", "18");
  nomUrl.searchParams.set("lat", lat.toFixed(6));
  nomUrl.searchParams.set("lon", lng.toFixed(6));

  const photonUrl = new URL("https://photon.komoot.io/reverse");
  photonUrl.searchParams.set("lat", lat.toFixed(6));
  photonUrl.searchParams.set("lon", lng.toFixed(6));
  photonUrl.searchParams.set("lang", "en");
  photonUrl.searchParams.set("limit", "6");

  const [nomRes, photonRes] = await Promise.allSettled([
    fetch(nomUrl.toString(), {
      signal: AbortSignal.timeout(8000),
      headers: {
        "User-Agent": "MGK-Gold-Covering-Storefront/1.0 (checkout-address-assist)",
        "Accept-Language": "en-IN,en",
      },
    }),
    fetch(photonUrl.toString(), { signal: AbortSignal.timeout(6000) }),
  ]);

  type NomPayload = { display_name?: string; address?: NominatimAddress; error?: string };
  let nomPayload: NomPayload | null = null;
  if (nomRes.status === "fulfilled" && nomRes.value.ok) {
    nomPayload = (await nomRes.value.json().catch(() => null)) as NomPayload | null;
  }

  let photonFeatures: PhotonFeature[] = [];
  if (photonRes.status === "fulfilled" && photonRes.value.ok) {
    const phJson = (await photonRes.value.json().catch(() => null)) as { features?: PhotonFeature[] } | null;
    photonFeatures = phJson?.features || [];
  }

  const resolvedNom = nomPayload as NomPayload | null;
  if ((!resolvedNom || resolvedNom.error || !resolvedNom.address) && photonFeatures.length === 0) {
    return null;
  }

  const a: NominatimAddress = resolvedNom?.address || {};
  const countryCode = clean(a.country_code || photonFeatures[0]?.properties?.countrycode).toUpperCase() || "IN";

  // Extract distinct PIN codes across Nominatim + Photon
  const pinSet = new Set<string>();
  const nomPin = normalizePincode(clean(a.postcode), countryCode);
  if (nomPin) pinSet.add(nomPin);
  for (const f of photonFeatures) {
    const pp = normalizePincode(clean(f.properties?.postcode), countryCode);
    if (pp) pinSet.add(pp);
  }
  const pincodeOptions = Array.from(pinSet);

  // Pick best street/house/locality from Nominatim first, enriched by Photon street features
  const photonStreet = photonFeatures.find((f) => f.properties?.type === "street" && f.properties?.name)?.properties;
  const photonWithStreet = photonFeatures.find((f) => clean(f.properties?.street))?.properties;
  const photonWithHouse = photonFeatures.find((f) => clean(f.properties?.housenumber))?.properties;
  const photonWithLocality = photonFeatures.find((f) => clean(f.properties?.locality))?.properties;

  const houseNumber = clean(a.house_number || photonWithHouse?.housenumber);
  const building = clean(a.building || a.apartment || a.office || a.shop);
  const road = clean(a.road || a.pedestrian || a.residential || photonWithStreet?.street || photonStreet?.name);

  // Avoid putting "Ward 22 ..." or "GHMC East Zone" as the primary neighbourhood if a real locality exists
  const cleanSuburb = (val: string | undefined) => {
    const s = clean(val);
    return /^ward\s+\d+|municipal corporation|zone$/i.test(s) ? "" : s;
  };
  const neighbourhood = clean(
    cleanSuburb(a.neighbourhood) ||
      cleanSuburb(a.suburb) ||
      cleanSuburb(photonWithLocality?.locality) ||
      cleanSuburb(a.quarter) ||
      cleanSuburb(a.hamlet) ||
      cleanSuburb(a.suburb) ||
      a.suburb ||
      a.city_district
  );
  const city = clean(a.city || a.town || a.village || a.municipality || photonFeatures[0]?.properties?.city);
  const district = clean(a.state_district || a.county || photonFeatures[0]?.properties?.county);
  const state = clean(a.state || photonFeatures[0]?.properties?.state);
  const country = clean(a.country || photonFeatures[0]?.properties?.country || "India");

  // Collect nearby buildings/landmarks strictly as optional suggestions (never auto-select businesses!)
  const nearbyPlaces: NearbyPlace[] = [];
  const seen = new Set<string>();
  for (const f of photonFeatures) {
    const p = f.properties;
    const name = clean(p?.name);
    if (!name || name === road || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    nearbyPlaces.push({
      name,
      kind: clean(p?.osm_value || p?.osm_key || p?.type).replace(/_/g, " ") || "nearby",
      street: clean(p?.street) || undefined,
    });
  }

  return {
    provider: photonFeatures.length > 0 ? "osm_nominatim_photon" : "openstreetmap_nominatim",
    provider_note: note,
    house_number: houseNumber,
    building,
    road,
    neighbourhood,
    landmark: "",
    city,
    district,
    state,
    pincode: pincodeOptions[0] || "",
    pincode_options: pincodeOptions,
    country,
    country_code: countryCode,
    address_line1: [houseNumber, building, road].filter(Boolean).join(", "),
    address_line2: neighbourhood,
    formatted_address:
      clean(resolvedNom?.display_name) ||
      [road, neighbourhood, city, district, state, pincodeOptions[0], country].filter(Boolean).join(", "),
    nearby_places: nearbyPlaces.slice(0, 5),
  };
}

/**
 * GET /api/location/reverse?lat=...&lng=...
 * Ranked Google Maps Geocoding -> OSM Nominatim + Photon fallback.
 * Returns structured components, alternate PIN options, and optional nearby landmarks.
 */
router.get("/reverse", requireAuth, async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return res.status(400).json({ error: "Invalid latitude or longitude coordinates." });
    }

    if (!allowLookup(req.user!.id)) {
      return res.status(429).json({ error: "Too many location requests. Please wait a moment and try again." });
    }

    const cacheKey = `v2:${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = readGeocodeCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const googleKey = process.env.GOOGLE_MAPS_API_KEY || "";
    let googleNote: string | undefined;
    let result: ReverseResult | null = null;

    if (googleKey) {
      const g = await reverseWithGoogle(lat, lng, googleKey).catch(() => ({ result: null, note: "google_request_failed" }));
      result = g.result;
      googleNote = g.note;
    }

    if (!result) {
      result = await reverseWithOpenSources(lat, lng, googleNote).catch(() => null);
    }

    if (!result) {
      return res.status(502).json({
        error: "Could not resolve a street address for your coordinates right now. Please enter your address manually.",
      });
    }

    const warnings: string[] = [];
    if (!result.house_number && !result.building) {
      warnings.push("House / flat / building number could not be detected — please add it manually.");
    }
    if (!result.pincode) {
      warnings.push("PIN code could not be detected — please enter your 6-digit Indian PIN code.");
    }
    if (result.pincode_options.length > 1) {
      warnings.push(`Multiple PIN codes (${result.pincode_options.join(", ")}) were found near this area — please confirm the right one.`);
    }
    if (!result.city) warnings.push("City could not be detected — please verify it.");
    if (!result.state) warnings.push("State could not be detected — please verify it.");

    const payload = {
      ...result,
      coordinates: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
      approximate: false,
      warnings,
    };
    writeGeocodeCache(cacheKey, payload);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/location/pincode?code=500060
 * Validates a 6-digit Indian PIN code against India Post directory (api.postalpincode.in).
 */
router.get("/pincode", requireAuth, async (req, res, next) => {
  try {
    const code = String(req.query.code || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: "Enter a valid 6-digit Indian PIN code." });
    }
    const cacheKey = `pin:${code}`;
    const cached = readGeocodeCache(cacheKey);
    if (cached) return res.json(cached);

    const response = await fetch(`https://api.postalpincode.in/pincode/${code}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      return res.status(502).json({ error: "PIN code directory is temporarily unavailable." });
    }
    const json = (await response.json()) as Array<{
      Status?: string;
      PostOffice?: Array<{ Name?: string; District?: string; State?: string; Block?: string }> | null;
    }>;
    const entry = json?.[0];
    if (!entry || entry.Status !== "Success" || !entry.PostOffice?.length) {
      return res.json({ valid: false, pincode: code, post_offices: [] });
    }
    const result = {
      valid: true,
      pincode: code,
      district: entry.PostOffice[0].District || "",
      state: entry.PostOffice[0].State || "",
      post_offices: entry.PostOffice.slice(0, 6).map((po) => po.Name || "").filter(Boolean),
    };
    writeGeocodeCache(cacheKey, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/location/ip
 * Approximate IP-based geolocation fallback (NEVER treated as a confirmed street address).
 */
router.get("/ip", requireAuth, async (req, res, next) => {
  try {
    if (!allowLookup(`ip:${req.user!.id}`)) {
      return res.status(429).json({ error: "Too many location requests. Please wait a moment." });
    }

    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const isPrivateIp =
      !forwarded ||
      forwarded === "::1" ||
      forwarded.startsWith("127.") ||
      forwarded.startsWith("10.") ||
      forwarded.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(forwarded);

    const ipQuery = isPrivateIp ? "" : encodeURIComponent(forwarded);
    let data: {
      city?: string;
      state?: string;
      pincode?: string;
      country?: string;
      country_code?: string;
      latitude?: number;
      longitude?: number;
    } | null = null;

    try {
      const r1 = await fetch(`https://ipwho.is/${ipQuery}`, { signal: AbortSignal.timeout(5000) });
      if (r1.ok) {
        const j = (await r1.json()) as {
          success?: boolean;
          city?: string;
          region?: string;
          postal?: string;
          country?: string;
          country_code?: string;
          latitude?: number;
          longitude?: number;
        };
        if (j.success !== false && (j.city || j.region)) {
          const cc = clean(j.country_code).toUpperCase();
          data = {
            city: clean(j.city),
            state: clean(j.region),
            pincode: normalizePincode(clean(j.postal), cc),
            country: clean(j.country),
            country_code: cc,
            latitude: j.latitude,
            longitude: j.longitude,
          };
        }
      }
    } catch {
      // fall through
    }

    if (!data) {
      try {
        const r2 = await fetch(`https://ipapi.co/${ipQuery ? `${ipQuery}/` : ""}json/`, {
          signal: AbortSignal.timeout(5000),
          headers: { "User-Agent": "MGK-Gold-Covering-Storefront/1.0" },
        });
        if (r2.ok) {
          const j = (await r2.json()) as {
            city?: string;
            region?: string;
            postal?: string;
            country_name?: string;
            country_code?: string;
            latitude?: number;
            longitude?: number;
            error?: boolean;
          };
          if (!j.error && (j.city || j.region)) {
            const cc = clean(j.country_code).toUpperCase();
            data = {
              city: clean(j.city),
              state: clean(j.region),
              pincode: normalizePincode(clean(j.postal), cc),
              country: clean(j.country_name),
              country_code: cc,
              latitude: j.latitude,
              longitude: j.longitude,
            };
          }
        }
      } catch {
        // ignore
      }
    }

    // Tertiary fallback: ipinfo.io (ported from SS-Fresh-Supermarket pattern)
    if (!data) {
      try {
        const r3 = await fetch(`https://ipinfo.io/${ipQuery ? `${ipQuery}/` : ""}json`, {
          signal: AbortSignal.timeout(5000),
          headers: { "User-Agent": "MGK-Gold-Covering-Storefront/1.0" },
        });
        if (r3.ok) {
          const j = (await r3.json()) as {
            city?: string;
            region?: string;
            postal?: string;
            country?: string;
            loc?: string;
          };
          if (j.city || j.region) {
            const [latStr, lngStr] = (j.loc || "").split(",");
            const cc = clean(j.country).toUpperCase();
            data = {
              city: clean(j.city),
              state: clean(j.region),
              pincode: normalizePincode(clean(j.postal), cc),
              country: cc === "IN" ? "India" : cc,
              country_code: cc,
              latitude: latStr ? Number(latStr) : undefined,
              longitude: lngStr ? Number(lngStr) : undefined,
            };
          }
        }
      } catch {
        // ignore
      }
    }

    if (!data) {
      return res.status(502).json({ error: "Could not detect approximate location. Please enter your address manually." });
    }

    res.json({
      provider: "ip_geolocation",
      approximate: true,
      house_number: "",
      building: "",
      road: "",
      neighbourhood: "",
      landmark: "",
      city: data.city || "",
      district: "",
      state: data.state || "",
      pincode: data.pincode || "",
      pincode_options: data.pincode ? [data.pincode] : [],
      country: data.country || "",
      country_code: data.country_code || "",
      address_line1: "",
      address_line2: "",
      formatted_address: [data.city, data.state, data.pincode, data.country].filter(Boolean).join(", "),
      nearby_places: [],
      coordinates:
        typeof data.latitude === "number" && typeof data.longitude === "number"
          ? { lat: data.latitude, lng: data.longitude }
          : undefined,
      warnings: [
        "Approximate location detected from your network (IP). Drag the map pin or enter your exact house/flat, street, and PIN code manually.",
      ],
    });
  } catch (err) {
    next(err);
  }
});

export default router;
