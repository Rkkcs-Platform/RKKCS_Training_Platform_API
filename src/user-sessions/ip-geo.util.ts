import type {
  GpsPermissionStatus,
  RequestLocationInfo,
} from '../schemas/user-request-log.schema';

interface CachedIpGeo {
  info: RequestLocationInfo;
  expiresAt: number;
}

interface CachedReverseGeo {
  label: string;
  expiresAt: number;
}

const IP_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const IP_SECONDARY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes for non-ipwho.is results
const IP_FALLBACK_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes when external lookup fails
const GPS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_SIZE = 2000;
const LOOKUP_TIMEOUT_MS = 3500;
const IPWHO_RETRY_COUNT = 3;

const ipGeoCache = new Map<string, CachedIpGeo>();
const reverseGeoCache = new Map<string, CachedReverseGeo>();
const ipGeoInflight = new Map<string, Promise<RequestLocationInfo>>();
const reverseGeoInflight = new Map<string, Promise<string>>();

export function cleanIpAddress(rawIp?: string): string {
  if (!rawIp) return '';
  let ip = rawIp.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

export function stripIpPrefix(label?: string): string {
  if (!label) return '';
  return label.replace(/^(?:IP:\s*)+/i, '').trim();
}

export function isPrivateOrLoopbackIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  return false;
}

function uniqueJoin(parts: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const value = part?.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchFromIpWhoIs(ip: string): Promise<RequestLocationInfo | null> {
  try {
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      success?: boolean;
      city?: string;
      region?: string;
      country?: string;
      latitude?: number;
      longitude?: number;
      connection?: { isp?: string; org?: string };
    };
    if (!data || data.success === false) return null;

    const uniquePlace = uniqueJoin([data.city, data.region, data.country]);
    if (!uniquePlace.length) return null;

    const isp =
      data.connection?.isp?.trim() || data.connection?.org?.trim() || undefined;

    return {
      source: 'ip',
      label: uniquePlace.join(', '),
      isp,
      lat: typeof data.latitude === 'number' ? data.latitude : undefined,
      lng: typeof data.longitude === 'number' ? data.longitude : undefined,
    };
  } catch {
    return null;
  }
}

async function fetchFromIpWhoIsWithRetry(
  ip: string,
): Promise<RequestLocationInfo | null> {
  for (let attempt = 1; attempt <= IPWHO_RETRY_COUNT; attempt += 1) {
    const result = await fetchFromIpWhoIs(ip);
    if (result) return result;
    if (attempt < IPWHO_RETRY_COUNT) {
      await sleep(250 * attempt);
    }
  }
  return null;
}

async function fetchFromFreeIpApi(ip: string): Promise<RequestLocationInfo | null> {
  try {
    const res = await fetch(
      `https://freeipapi.com/api/json/${encodeURIComponent(ip)}`,
      {
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      cityName?: string;
      regionName?: string;
      countryName?: string;
      latitude?: number;
      longitude?: number;
      asnOrganization?: string;
    };
    const uniquePlace = uniqueJoin([
      data?.cityName,
      data?.regionName,
      data?.countryName,
    ]);
    if (!uniquePlace.length) return null;

    return {
      source: 'ip',
      label: uniquePlace.join(', '),
      isp: data?.asnOrganization?.trim() || undefined,
      lat: typeof data?.latitude === 'number' ? data.latitude : undefined,
      lng: typeof data?.longitude === 'number' ? data.longitude : undefined,
    };
  } catch {
    return null;
  }
}

async function fetchFromIpApiCom(ip: string): Promise<RequestLocationInfo | null> {
  try {
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city,lat,lon,isp,org`,
      {
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: string;
      city?: string;
      regionName?: string;
      country?: string;
      lat?: number;
      lon?: number;
      isp?: string;
      org?: string;
    };
    if (!data || data.status !== 'success') return null;

    const uniquePlace = uniqueJoin([data.city, data.regionName, data.country]);
    if (!uniquePlace.length) return null;

    return {
      source: 'ip',
      label: uniquePlace.join(', '),
      isp: data.isp?.trim() || data.org?.trim() || undefined,
      lat: typeof data.lat === 'number' ? data.lat : undefined,
      lng: typeof data.lon === 'number' ? data.lon : undefined,
    };
  } catch {
    return null;
  }
}

function formatReverseGeoLabel(data: {
  name?: string;
  display_name?: string;
  address?: {
    shop?: string;
    amenity?: string;
    building?: string;
    house_number?: string;
    road?: string;
    suburb?: string;
    quarter?: string;
    neighbourhood?: string;
    city_district?: string;
    county?: string;
    city?: string;
    state?: string;
  };
}): string {
  const addr = data.address;
  if (!addr) {
    return data.display_name?.split(',').slice(0, 4).join(',').trim() || '';
  }

  const placeName = uniqueJoin([
    data.name,
    addr.shop,
    addr.amenity,
    addr.building,
  ])[0];
  const street = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
  const city = addr.city || addr.state;
  const parts = uniqueJoin([
    placeName && placeName !== addr.road ? placeName : undefined,
    street || addr.road,
    city,
  ]);

  if (parts.length >= 2) {
    return parts.join(', ');
  }

  const fallback = uniqueJoin([
    street || addr.road,
    addr.quarter || addr.neighbourhood || addr.suburb,
    addr.city_district || addr.county,
    city,
  ]);
  if (fallback.length) return fallback.join(', ');

  return data.display_name?.split(',').slice(0, 4).join(',').trim() || '';
}

async function reverseFromNominatim(
  lat: number,
  lng: number,
): Promise<string> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat),
    )}&lon=${encodeURIComponent(String(lng))}&accept-language=vi`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RKKCS-Operations-Platform/1.0',
      },
    });
    if (!res.ok) return '';

    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: {
        shop?: string;
        amenity?: string;
        building?: string;
        house_number?: string;
        road?: string;
        suburb?: string;
        quarter?: string;
        neighbourhood?: string;
        city_district?: string;
        county?: string;
        city?: string;
        state?: string;
      };
    };
    return formatReverseGeoLabel(data);
  } catch {
    return '';
  }
}

async function reverseFromPhoton(lat: number, lng: number): Promise<string> {
  try {
    const url = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(
      String(lat),
    )}&lon=${encodeURIComponent(String(lng))}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return '';

    const data = (await res.json()) as {
      features?: Array<{
        properties?: {
          name?: string;
          housenumber?: string;
          street?: string;
          city?: string;
          state?: string;
        };
      }>;
    };
    const props = data.features?.[0]?.properties;
    if (!props) return '';

    const street = [props.housenumber, props.street]
      .filter(Boolean)
      .join(' ')
      .trim();
    return uniqueJoin([
      props.name && props.name !== props.street ? props.name : undefined,
      street || props.street,
      props.city || props.state,
    ]).join(', ');
  } catch {
    return '';
  }
}

async function reverseGeocodeLabel(
  lat: number,
  lng: number,
): Promise<string> {
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const now = Date.now();
  const cached = reverseGeoCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.label;
  }

  const inflight = reverseGeoInflight.get(cacheKey);
  if (inflight) return inflight;

  const lookup = (async () => {
    const label =
      (await reverseFromNominatim(lat, lng)) ||
      (await reverseFromPhoton(lat, lng));
    if (!label) return '';

    if (reverseGeoCache.size >= MAX_CACHE_SIZE) {
      const firstKey = reverseGeoCache.keys().next().value;
      if (firstKey) reverseGeoCache.delete(firstKey);
    }
    reverseGeoCache.set(cacheKey, {
      label,
      expiresAt: now + GPS_CACHE_TTL_MS,
    });
    return label;
  })();

  reverseGeoInflight.set(cacheKey, lookup);
  try {
    return await lookup;
  } finally {
    reverseGeoInflight.delete(cacheKey);
  }
}

async function enrichWithStreetAddress(
  info: RequestLocationInfo,
): Promise<RequestLocationInfo> {
  if (typeof info.lat !== 'number' || typeof info.lng !== 'number') {
    return info;
  }
  const streetLabel = await reverseGeocodeLabel(info.lat, info.lng);
  if (!streetLabel) return info;
  return {
    ...info,
    label: streetLabel,
  };
}

export async function resolveIpLocation(
  rawIp?: string,
  gpsPermission?: GpsPermissionStatus,
  gpsError?: string,
): Promise<RequestLocationInfo> {
  const ip = cleanIpAddress(rawIp);

  if (isPrivateOrLoopbackIp(ip)) {
    return {
      source: 'ip',
      label: 'Localhost / Mạng nội bộ',
      isp: 'LAN',
      gpsPermission,
      gpsError,
    };
  }

  const now = Date.now();
  const cached = ipGeoCache.get(ip);
  if (cached && cached.expiresAt > now) {
    return {
      ...cached.info,
      gpsPermission: gpsPermission ?? cached.info.gpsPermission,
      gpsError: gpsError ?? cached.info.gpsError,
    };
  }

  const inflight = ipGeoInflight.get(ip);
  if (inflight) {
    const info = await inflight;
    return {
      ...info,
      gpsPermission: gpsPermission ?? info.gpsPermission,
      gpsError: gpsError ?? info.gpsError,
    };
  }

  const lookup = (async (): Promise<RequestLocationInfo> => {
    const ipWhoIsResult = await fetchFromIpWhoIsWithRetry(ip);
    const resolvedRaw =
      ipWhoIsResult ||
      (await fetchFromFreeIpApi(ip)) ||
      (await fetchFromIpApiCom(ip));
    const resolved = resolvedRaw
      ? await enrichWithStreetAddress(resolvedRaw)
      : null;

    if (ipGeoCache.size >= MAX_CACHE_SIZE) {
      const firstKey = ipGeoCache.keys().next().value;
      if (firstKey) ipGeoCache.delete(firstKey);
    }

    if (resolved) {
      const ttl = ipWhoIsResult ? IP_CACHE_TTL_MS : IP_SECONDARY_CACHE_TTL_MS;
      ipGeoCache.set(ip, { info: resolved, expiresAt: Date.now() + ttl });
      return resolved;
    }

    const fallbackInfo: RequestLocationInfo = {
      source: 'ip',
      label: ip,
    };
    ipGeoCache.set(ip, {
      info: fallbackInfo,
      expiresAt: Date.now() + IP_FALLBACK_CACHE_TTL_MS,
    });
    return fallbackInfo;
  })();

  ipGeoInflight.set(ip, lookup);
  try {
    const info = await lookup;
    return {
      ...info,
      gpsPermission,
      gpsError,
    };
  } finally {
    ipGeoInflight.delete(ip);
  }
}

export async function resolveGpsLocation(params: {
  lat: number;
  lng: number;
  accuracy?: number;
  rawIp?: string;
}): Promise<RequestLocationInfo> {
  const { lat, lng, accuracy } = params;
  const label = await reverseGeocodeLabel(lat, lng);

  let isp: string | undefined;
  if (params.rawIp) {
    const ipInfo = await resolveIpLocation(params.rawIp, 'granted');
    isp = ipInfo.isp;
  }

  return {
    source: 'gps',
    label: label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    isp,
    lat,
    lng,
    accuracy,
    gpsPermission: 'granted',
  };
}
