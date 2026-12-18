import type { RequestLocationInfo } from '../schemas/user-request-log.schema';

interface CachedIpGeo {
  info: RequestLocationInfo;
  expiresAt: number;
}

interface CachedReverseGeo {
  label: string;
  expiresAt: number;
}

const IP_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const GPS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_SIZE = 2000;

const ipGeoCache = new Map<string, CachedIpGeo>();
const gpsLabelCache = new Map<string, CachedReverseGeo>();

export function cleanIpAddress(rawIp?: string): string {
  if (!rawIp) return '';
  let ip = rawIp.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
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

export async function resolveIpLocation(
  rawIp?: string,
  gpsPermission?: RequestLocationInfo['gpsPermission'],
): Promise<RequestLocationInfo> {
  const ip = cleanIpAddress(rawIp);

  if (isPrivateOrLoopbackIp(ip)) {
    return {
      source: 'ip',
      label: 'Localhost / Mạng nội bộ',
      isp: 'LAN',
      gpsPermission,
    };
  }

  const now = Date.now();
  const cached = ipGeoCache.get(ip);
  if (cached && cached.expiresAt > now) {
    return {
      ...cached.info,
      gpsPermission: gpsPermission ?? cached.info.gpsPermission,
    };
  }

  try {
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(2500),
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        success?: boolean;
        city?: string;
        region?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
        connection?: { isp?: string; org?: string };
      };

      if (data && data.success !== false) {
        const place = [data.city, data.region, data.country]
          .map((s) => s?.trim())
          .filter(Boolean);
        const uniquePlace = [...new Set(place)];
        const isp =
          data.connection?.isp?.trim() ||
          data.connection?.org?.trim() ||
          undefined;

        const info: RequestLocationInfo = {
          source: 'ip',
          label: uniquePlace.length ? uniquePlace.join(', ') : `IP ${ip}`,
          isp,
          lat: typeof data.latitude === 'number' ? data.latitude : undefined,
          lng: typeof data.longitude === 'number' ? data.longitude : undefined,
          gpsPermission,
        };

        if (ipGeoCache.size >= MAX_CACHE_SIZE) {
          const firstKey = ipGeoCache.keys().next().value;
          if (firstKey) ipGeoCache.delete(firstKey);
        }
        ipGeoCache.set(ip, { info, expiresAt: now + IP_CACHE_TTL_MS });
        return info;
      }
    }
  } catch {
    // Silent fallback when offline or rate-limited
  }

  return {
    source: 'ip',
    label: `IP: ${ip}`,
    gpsPermission,
  };
}

export async function resolveGpsLocation(params: {
  lat: number;
  lng: number;
  accuracy?: number;
  rawIp?: string;
}): Promise<RequestLocationInfo> {
  const { lat, lng, accuracy } = params;
  const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const now = Date.now();

  let label = '';
  const cached = gpsLabelCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    label = cached.label;
  } else {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        String(lat),
      )}&lon=${encodeURIComponent(String(lng))}&accept-language=vi`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(2500),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'RKKCS-Operations-Platform/1.0',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          display_name?: string;
          address?: {
            road?: string;
            suburb?: string;
            quarter?: string;
            city_district?: string;
            county?: string;
            city?: string;
            state?: string;
          };
        };
        const addr = data.address;
        if (addr) {
          const parts = [
            addr.road,
            addr.quarter || addr.suburb,
            addr.city_district || addr.county,
            addr.city || addr.state,
          ].filter(Boolean);
          if (parts.length) {
            label = parts.join(', ');
          }
        }
        if (!label && data.display_name) {
          label = data.display_name.split(',').slice(0, 4).join(',').trim();
        }
        if (label) {
          if (gpsLabelCache.size >= MAX_CACHE_SIZE) {
            const firstKey = gpsLabelCache.keys().next().value;
            if (firstKey) gpsLabelCache.delete(firstKey);
          }
          gpsLabelCache.set(cacheKey, {
            label,
            expiresAt: now + GPS_CACHE_TTL_MS,
          });
        }
      }
    } catch {
      // Fallback to lat,lng coordinates
    }
  }

  // Also grab ISP if IP is cached/available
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
