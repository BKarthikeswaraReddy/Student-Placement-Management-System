/**
 * Shared Fetch API client for Placely (Student Placement Management System).
 * Always sends session cookies (`credentials: 'include'`), normalizes JSON errors,
 * supports authenticated binary downloads (CSV & private PDFs), and handles
 * centralized 401 session expiry on protected portal routes without redirect loops.
 */

const PROTECTED_PORTAL_PREFIXES = ['/student/', '/recruiter/', '/admin/'];

export class ApiError extends Error {
  constructor(message, status, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export function isProtectedPortalPath(pathname) {
  const normalized = String(pathname || '');
  return PROTECTED_PORTAL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function defaultStatusMessage(status) {
  switch (status) {
    case 400:
      return 'Please check the submitted details and try again.';
    case 401:
      return 'Your session has expired. Please sign in again.';
    case 403:
      return 'You do not have permission to perform this action.';
    case 404:
      return 'The requested record could not be found.';
    case 409:
      return 'This action conflicts with an existing record.';
    case 429:
      return 'Too many requests. Please wait a moment before trying again.';
    case 503:
      return 'The service is temporarily unavailable. Please try again shortly.';
    default:
      return status >= 500
        ? 'An unexpected server error occurred. Please try again.'
        : `Request failed with status ${status}.`;
  }
}

export function handleSessionExpiryRedirect() {
  if (typeof window === 'undefined' || !window.location) return false;
  const currentPath = window.location.pathname || '/';
  if (currentPath === '/login.html' || !isProtectedPortalPath(currentPath)) {
    return false;
  }
  const nextTarget = encodeURIComponent(currentPath + (window.location.search || ''));
  window.location.replace(`/login.html?reason=session_expired&next=${nextTarget}`);
  return true;
}

export function extractFilenameFromDisposition(dispositionHeader, fallback = 'download') {
  const header = String(dispositionHeader || '');
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim()).replace(/[/\\]/g, '_');
    } catch {
      // Fall through to standard filename match
    }
  }
  const quotedMatch = header.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1].trim().replace(/[/\\]/g, '_');
  }
  const bareMatch = header.match(/filename\s*=\s*([^;]+)/i);
  if (bareMatch && bareMatch[1]) {
    return bareMatch[1].trim().replace(/[/\\]/g, '_');
  }
  return fallback;
}

async function parseErrorPayload(response) {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  return null;
}

export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body = undefined,
    headers = {},
    skipAuthRedirect = false,
  } = options;

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const requestHeaders = { ...headers };

  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(normalizedMethod) &&
    !requestHeaders['X-Requested-With']
  ) {
    requestHeaders['X-Requested-With'] = 'fetch';
  }

  if (body !== undefined && !isFormData && !requestHeaders['Content-Type']) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(path, {
      method: normalizedMethod,
      credentials: 'include',
      headers: requestHeaders,
      body: body !== undefined ? (isFormData ? body : JSON.stringify(body)) : undefined,
    });
  } catch {
    throw new ApiError('Unable to reach the server. Please check your connection.', 0);
  }

  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    if (response.status === 401 && !skipAuthRedirect) {
      handleSessionExpiryRedirect();
    }
    const message =
      payload?.error?.message ||
      payload?.message ||
      defaultStatusMessage(response.status);
    const details = payload?.error?.details || null;
    throw new ApiError(message, response.status, details);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return response.json();
  }
  return null;
}

/**
 * Authenticated binary download helper for Admin CSV exports and private PDF documents.
 * Uses session cookies and triggers a browser download with the server-provided filename.
 */
export async function apiDownload(path, fallbackFilename = 'download', options = {}) {
  const { skipAuthRedirect = false } = options;

  let response;
  try {
    response = await fetch(path, {
      method: 'GET',
      credentials: 'include',
    });
  } catch {
    throw new ApiError('Unable to reach the server to download this file.', 0);
  }

  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    if (response.status === 401 && !skipAuthRedirect) {
      handleSessionExpiryRedirect();
    }
    const message =
      payload?.error?.message ||
      payload?.message ||
      defaultStatusMessage(response.status);
    throw new ApiError(message, response.status, payload?.error?.details || null);
  }

  const blob = await response.blob();
  const filename = extractFilenameFromDisposition(
    response.headers.get('content-disposition'),
    fallbackFilename
  );

  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  return { blob, filename, contentType: response.headers.get('content-type') || '' };
}

export const api = {
  get: (path, options = {}) => apiRequest(path, { ...options, method: 'GET' }),
  post: (path, body, options = {}) => apiRequest(path, { ...options, method: 'POST', body }),
  put: (path, body, options = {}) => apiRequest(path, { ...options, method: 'PUT', body }),
  patch: (path, body, options = {}) => apiRequest(path, { ...options, method: 'PATCH', body }),
  delete: (path, options = {}) => apiRequest(path, { ...options, method: 'DELETE' }),
  download: apiDownload,
};
