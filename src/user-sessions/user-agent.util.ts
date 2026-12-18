import type {
  BrowserMetadata,
  GpsPermissionStatus,
} from '../schemas/user-request-log.schema';

const SAMSUNG_MODEL_MAP: Array<[RegExp, string]> = [
  [/^SM-A05/i, 'Samsung A05'],
  [/^SM-A06/i, 'Samsung A06'],
  [/^SM-A14/i, 'Samsung A14'],
  [/^SM-A15/i, 'Samsung A15'],
  [/^SM-A16/i, 'Samsung A16'],
  [/^SM-A17/i, 'Samsung A17'],
  [/^SM-A25/i, 'Samsung A25'],
  [/^SM-A26/i, 'Samsung A26'],
  [/^SM-A34/i, 'Samsung A34'],
  [/^SM-A35/i, 'Samsung A35'],
  [/^SM-A36/i, 'Samsung A36'],
  [/^SM-A54/i, 'Samsung A54'],
  [/^SM-A55/i, 'Samsung A55'],
  [/^SM-A56/i, 'Samsung A56'],
  [/^SM-S938/i, 'Samsung S25 Ultra'],
  [/^SM-S93/i, 'Samsung S25'],
  [/^SM-S928/i, 'Samsung S24 Ultra'],
  [/^SM-S92/i, 'Samsung S24'],
  [/^SM-S91/i, 'Samsung S23'],
  [/^SM-S90/i, 'Samsung S22'],
  [/^SM-G99/i, 'Samsung S21'],
  [/^SM-M/i, 'Samsung Galaxy M'],
  [/^SM-/i, 'Samsung Galaxy'],
];

const ROUTE_NAME_VI: Record<string, string> = {
  '/': 'Tổng quan',
  '/login': 'Đăng nhập',
  '/transactions': 'Trung tâm giao dịch (Nhập mã)',
  '/orders': 'Danh sách đơn hàng',
  '/shipments': 'Danh sách vận chuyển',
  '/customers': 'Khách hàng',
  '/payments': 'Thanh toán',
  '/statistics': 'Thống kê cá nhân',
  '/history': 'Lịch sử nhập mã',
  '/news': 'Tin tức',
  '/profile': 'Hồ sơ cá nhân',
  '/settings': 'Cài đặt',
  '/menu': 'Danh mục',
};

export function normalizeDeviceModel(rawModel: string): string {
  const cleaned = rawModel.replace(/^"+|"+$/g, '').trim();
  if (!cleaned || cleaned === 'K') return '';

  for (const [pattern, friendly] of SAMSUNG_MODEL_MAP) {
    if (pattern.test(cleaned)) {
      return friendly === 'Samsung Galaxy' ? `Samsung (${cleaned})` : friendly;
    }
  }

  if (/^Pixel/i.test(cleaned)) return `Google ${cleaned}`;
  if (/^CPH\d+/i.test(cleaned)) return `OPPO (${cleaned})`;
  if (/^RMX\d+/i.test(cleaned)) return `Realme (${cleaned})`;
  if (/^2\d{4}[A-Z0-9]+/i.test(cleaned) || /^Redmi/i.test(cleaned)) {
    return cleaned.toLowerCase().startsWith('redmi')
      ? cleaned
      : `Xiaomi (${cleaned})`;
  }

  return cleaned;
}

export function extractDeviceAndBrowser(headers: Record<string, unknown>): {
  device: string;
  browser: string;
  userAgent: string;
} {
  const getHeader = (name: string): string => {
    const val = headers[name.toLowerCase()];
    if (Array.isArray(val)) return String(val[0] ?? '').trim();
    return typeof val === 'string' ? val.trim() : '';
  };

  const safeDecode = (raw: string): string => {
    if (!raw) return '';
    try {
      return decodeURIComponent(raw).trim();
    } catch {
      return raw.trim();
    }
  };

  const ua = getHeader('user-agent');
  const clientDevice = safeDecode(getHeader('x-client-device'));
  const clientBrowser = safeDecode(getHeader('x-client-browser'));
  const chModel = normalizeDeviceModel(getHeader('sec-ch-ua-model'));

  // 1. Resolve Browser
  let browser = clientBrowser;
  if (!browser) {
    if (/CocCocBrowser\/([\d.]+)/i.test(ua)) {
      browser = 'Cốc Cốc';
    } else if (/Zalo/i.test(ua)) {
      browser = 'Zalo WebView';
    } else if (/FBAN|FBAV/i.test(ua)) {
      browser = 'Facebook WebView';
    } else if (/EdgA?\/([\d]+)/i.test(ua)) {
      const ver = ua.match(/EdgA?\/([\d]+)/i)?.[1];
      browser = ver ? `Edge ${ver}` : 'Edge';
    } else if (/OPR\/([\d]+)/i.test(ua)) {
      browser = 'Opera';
    } else if (/CriOS\/([\d]+)/i.test(ua)) {
      const ver = ua.match(/CriOS\/([\d]+)/i)?.[1];
      browser = ver ? `Chrome ${ver} (iOS)` : 'Chrome (iOS)';
    } else if (/Chrome\/([\d]+)/i.test(ua)) {
      const ver = ua.match(/Chrome\/([\d]+)/i)?.[1];
      browser = ver ? `Chrome ${ver}` : 'Chrome';
    } else if (/FxiOS\/([\d]+)/i.test(ua) || /Firefox\/([\d]+)/i.test(ua)) {
      const ver = ua.match(/(?:Firefox|FxiOS)\/([\d]+)/i)?.[1];
      browser = ver ? `Firefox ${ver}` : 'Firefox';
    } else if (/Version\/([\d.]+).*Safari/i.test(ua) || /Safari\//i.test(ua)) {
      browser = 'Safari';
    } else {
      browser = 'Trình duyệt khác';
    }
  }

  // 2. Resolve Device
  let device = clientDevice ? normalizeDeviceModel(clientDevice) || clientDevice : chModel;
  if (!device) {
    // Parse Android model from User-Agent: "Android 14; SM-A165F Build/..."
    const androidMatch = ua.match(/Android\s+[\d.]+;\s*([^;)]+?)(?:\s+Build\/|\))/i);
    if (androidMatch?.[1]) {
      const parsedModel = normalizeDeviceModel(androidMatch[1]);
      device = parsedModel || 'Điện thoại Android';
    } else if (/iPhone/i.test(ua)) {
      device = 'iPhone';
    } else if (/iPad/i.test(ua)) {
      device = 'iPad';
    } else if (/Android/i.test(ua)) {
      device = 'Điện thoại Android';
    } else if (/Windows NT/i.test(ua)) {
      device = 'Windows PC';
    } else if (/Macintosh|Mac OS X/i.test(ua)) {
      device = 'Mac';
    } else if (/Linux/i.test(ua)) {
      device = 'Linux PC';
    } else {
      device = 'Thiết bị không xác định';
    }
  }

  return { device, browser, userAgent: ua };
}

export function parseOsFromUA(ua: string): string {
  const android = ua.match(/Android\s+([\d.]+)/i);
  if (android?.[1]) return `Android ${android[1]}`;
  const ios = ua.match(/(?:CPU iPhone OS|CPU OS)\s+([\d_]+)/i);
  if (ios?.[1]) return `iOS ${ios[1].replace(/_/g, '.')}`;
  if (/Windows NT 10\.0/i.test(ua)) return 'Windows 10/11';
  if (/Windows NT/i.test(ua)) return 'Windows';
  const mac = ua.match(/Mac OS X\s+([\d_]+)/i);
  if (mac?.[1]) return `macOS ${mac[1].replace(/_/g, '.')}`;
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown OS';
}

export interface ParsedClientGeoHeader {
  lat?: number;
  lng?: number;
  accuracy?: number;
  permission?: GpsPermissionStatus;
  gpsError?: string;
}

export function extractFullClientDetails(headers: Record<string, unknown>): {
  device: string;
  browser: string;
  os: string;
  userAgent: string;
  browserInfo: BrowserMetadata;
  clientGeo: ParsedClientGeoHeader;
} {
  const { device, browser, userAgent } = extractDeviceAndBrowser(headers);
  const getHeader = (name: string): string => {
    const val = headers[name.toLowerCase()];
    if (Array.isArray(val)) return String(val[0] ?? '').trim();
    return typeof val === 'string' ? val.trim() : '';
  };

  let clientMeta: Partial<BrowserMetadata> = {};
  const rawMeta = getHeader('x-client-meta');
  if (rawMeta) {
    try {
      const decoded = decodeURIComponent(rawMeta);
      const parsed = JSON.parse(decoded) as Partial<BrowserMetadata>;
      if (parsed && typeof parsed === 'object') {
        clientMeta = parsed;
      }
    } catch {
      // Ignore malformed header
    }
  }

  const os = clientMeta.os?.trim() || parseOsFromUA(userAgent);
  const platform = clientMeta.platform?.trim() || undefined;
  const touchPoints =
    typeof clientMeta.touchPoints === 'number'
      ? clientMeta.touchPoints
      : undefined;

  const claimsMobile = /Android|iPhone|iPad/i.test(userAgent);
  const desktopPlatform = /^(Win32|Win64|MacIntel|Linux x86_64)$/i.test(
    platform || '',
  );
  const emulationSuspected = Boolean(
    claimsMobile && desktopPlatform && (touchPoints === 0 || platform === 'Win32'),
  );

  const browserInfo: BrowserMetadata = {
    fullBrowser: clientMeta.fullBrowser || browser,
    os,
    screen: clientMeta.screen,
    viewport: clientMeta.viewport,
    dpr: typeof clientMeta.dpr === 'number' ? clientMeta.dpr : undefined,
    platform,
    touchPoints,
    language: clientMeta.language,
    timezone: clientMeta.timezone,
    network: clientMeta.network,
    emulationSuspected,
  };

  const clientGeo: ParsedClientGeoHeader = {};
  const rawGeo = getHeader('x-client-geo');
  if (rawGeo) {
    const [latStr, lngStr, accStr, permStr, errStr] = rawGeo.split(',');
    const lat = Number(latStr);
    const lng = Number(lngStr);
    const acc = Number(accStr);
    if (
      latStr &&
      lngStr &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      clientGeo.lat = lat;
      clientGeo.lng = lng;
      if (Number.isFinite(acc) && acc >= 0) {
        clientGeo.accuracy = Math.round(acc);
      }
    }
    if (
      permStr === 'granted' ||
      permStr === 'denied' ||
      permStr === 'prompt' ||
      permStr === 'disabled' ||
      permStr === 'unavailable' ||
      permStr === 'timeout'
    ) {
      clientGeo.permission = permStr;
    }
    if (errStr) {
      try {
        clientGeo.gpsError = decodeURIComponent(errStr).slice(0, 200);
      } catch {
        clientGeo.gpsError = errStr.slice(0, 200);
      }
    }
  }

  return {
    device,
    browser,
    os,
    userAgent,
    browserInfo,
    clientGeo,
  };
}

export function describeRouteVi(routePath: string): string {
  const clean = (routePath || '').split('?')[0].trim() || '/';
  if (ROUTE_NAME_VI[clean]) return ROUTE_NAME_VI[clean];
  if (clean.startsWith('/orders/')) return 'Chi tiết đơn hàng';
  if (clean.startsWith('/shipments/')) return 'Theo dõi chi tiết vận đơn';
  if (clean.startsWith('/customers/')) return 'Chi tiết khách hàng';
  if (clean.startsWith('/news/')) return 'Chi tiết tin tức';
  return clean;
}

export function describeUserRequest(params: {
  method: string;
  endpoint: string;
  clientRoute: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
}): { actionLabel: string; detail?: string } {
  const method = params.method.toUpperCase();
  const path = params.endpoint.split('?')[0].replace(/^\/api\/v1/, '') || '/';
  const body = params.body ?? {};
  const query = params.query ?? {};

  // Auth
  if (method === 'POST' && path === '/auth/login') {
    return { actionLabel: 'Đăng nhập hệ thống' };
  }
  if (method === 'POST' && path === '/auth/logout') {
    return { actionLabel: 'Đăng xuất hệ thống' };
  }
  if (method === 'POST' && path === '/auth/refresh') {
    return { actionLabel: 'Làm mới phiên đăng nhập' };
  }
  if (method === 'GET' && path === '/auth/me') {
    return { actionLabel: 'Xác thực thông tin tài khoản' };
  }

  // Code entry / Batches / Challenges
  if (
    method === 'POST' &&
    (path === '/batches/upload-code' || path === '/user/challenges/today/submit')
  ) {
    const code = typeof body.code === 'string' ? body.code.toUpperCase() : '';
    const batch = body.batchType === 'supplement' ? 'Đơn bổ sung' : 'Đơn chính';
    return {
      actionLabel: 'Nhập mã vận đơn',
      detail: code ? `Mã: ${code} (${batch})` : batch,
    };
  }
  if (method === 'PATCH' && path === '/batches/resubmit-code') {
    const code = typeof body.code === 'string' ? body.code.toUpperCase() : '';
    const order = body.order ? `#${String(body.order)}` : '';
    return {
      actionLabel: 'Đối soát lại mã vận đơn',
      detail: [order, code ? `Mã mới: ${code}` : ''].filter(Boolean).join(' · '),
    };
  }
  if (
    method === 'GET' &&
    (path === '/batches/today' || path === '/user/challenges/today')
  ) {
    const batch = query.batchType === 'supplement' ? 'Đơn bổ sung' : 'Đơn chính';
    return {
      actionLabel: 'Kiểm tra tiến độ ca hôm nay',
      detail: batch,
    };
  }
  if (
    method === 'GET' &&
    (path === '/batches/today/result' || path === '/user/challenges/today/result')
  ) {
    const batch = query.batchType === 'supplement' ? 'Đơn bổ sung' : 'Đơn chính';
    return {
      actionLabel: 'Tải danh sách đơn vừa nhận',
      detail: batch,
    };
  }
  if (
    method === 'GET' &&
    (path.startsWith('/batches/history/') || path.startsWith('/user/submissions/'))
  ) {
    const datePart = path.split('/').pop();
    return {
      actionLabel: 'Xem chi tiết lịch sử nhập mã',
      detail: datePart ? `Ngày ${datePart}` : undefined,
    };
  }
  if (
    method === 'GET' &&
    (path === '/batches/history' || path === '/user/submissions')
  ) {
    return { actionLabel: 'Xem lịch sử nhập mã' };
  }

  // Orders
  if (method === 'GET' && path.startsWith('/orders/by-transaction/')) {
    const code = path.split('/').pop();
    return {
      actionLabel: 'Tra cứu đơn hàng theo mã vận đơn',
      detail: code ? `Mã: ${code.toUpperCase()}` : undefined,
    };
  }
  if (method === 'GET' && path === '/orders/products') {
    return { actionLabel: 'Tải danh mục sản phẩm đơn hàng' };
  }
  if (method === 'GET' && path === '/orders/map-cities') {
    return { actionLabel: 'Tải dữ liệu bản đồ vận chuyển' };
  }
  if (method === 'GET' && /^\/orders\/[^/]+$/.test(path)) {
    return {
      actionLabel: 'Xem chi tiết đơn hàng',
      detail: `ID: ${path.split('/').pop()}`,
    };
  }
  if (method === 'PATCH' && /^\/orders\/[^/]+$/.test(path)) {
    return {
      actionLabel: 'Cập nhật đơn hàng',
      detail: `ID: ${path.split('/').pop()}`,
    };
  }
  if (method === 'GET' && path === '/orders') {
    return { actionLabel: 'Tra cứu danh sách đơn hàng' };
  }

  // Shipments
  if (method === 'GET' && /^\/shipments\/[^/]+\/tracking$/.test(path)) {
    return { actionLabel: 'Tra cứu hành trình vận đơn' };
  }
  if (method === 'GET' && /^\/shipments\/[^/]+$/.test(path)) {
    return {
      actionLabel: 'Xem chi tiết vận đơn',
      detail: `ID: ${path.split('/').pop()}`,
    };
  }
  if (method === 'GET' && path === '/shipments') {
    return { actionLabel: 'Tra cứu danh sách vận đơn' };
  }

  // Customers, Payments, Statistics, News, Profile
  if (method === 'GET' && /^\/customers\/[^/]+$/.test(path)) {
    return { actionLabel: 'Xem chi tiết khách hàng' };
  }
  if (method === 'GET' && path === '/customers') {
    return { actionLabel: 'Tra cứu danh sách khách hàng' };
  }
  if (method === 'GET' && path === '/payments') {
    return { actionLabel: 'Tra cứu lịch sử thanh toán' };
  }
  if (
    method === 'GET' &&
    (path === '/user/statistics' || path.startsWith('/statistics'))
  ) {
    return { actionLabel: 'Xem báo cáo & thống kê' };
  }
  if (method === 'GET' && path.startsWith('/news/')) {
    return { actionLabel: 'Đọc bài viết tin tức' };
  }
  if (method === 'GET' && path === '/news') {
    return { actionLabel: 'Xem danh sách tin tức' };
  }
  if (path.startsWith('/profile')) {
    return {
      actionLabel:
        method === 'GET' ? 'Xem hồ sơ cá nhân' : 'Cập nhật hồ sơ / mật khẩu',
    };
  }

  return {
    actionLabel: `Yêu cầu ${method} ${path}`,
  };
}
