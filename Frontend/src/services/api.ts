import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";

const TOKEN_STORAGE_KEY = "prestrokenet-token";
const REFRESH_TOKEN_STORAGE_KEY = "prestrokenet-refresh-token";
const USER_STORAGE_KEY = "prestrokenet-user";

const normalizeBaseUrl = (raw?: string): string => (raw ?? "").trim().replace(/\/+$/, "");

const configuredBaseUrl = normalizeBaseUrl(import.meta.env.VITE_API_URL);
const API_BASE_URL = configuredBaseUrl || (import.meta.env.DEV ? "http://localhost:8000" : "");
const IS_API_CONFIGURED = Boolean(API_BASE_URL);

if (!IS_API_CONFIGURED && import.meta.env.PROD) {
  console.error(
    "[PreStrokeNet] VITE_API_URL is not configured for this production build. " +
      "Set VITE_API_URL to your deployed FastAPI backend URL in Vercel Environment Variables and redeploy.",
  );
}

export class ApiError extends Error {
  readonly status?: number;
  readonly kind: "config" | "network" | "auth" | "forbidden" | "not_found" | "invalid_json" | "server" | "unknown";

  constructor(
    message: string,
    kind: ApiError["kind"],
    status?: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
  }
}

const MISSING_CONFIG_MESSAGE =
  "Backend API URL is not configured. Set VITE_API_URL in your environment variables and rebuild the app.";

const NETWORK_OR_CORS_MESSAGE =
  "Couldn't reach the backend server. Verify the backend is running and that this site's origin is allowed by CORS.";

const api = axios.create({
  baseURL: API_BASE_URL || undefined,
  headers: { "Content-Type": "application/json" },
});

const refreshClient = axios.create({
  baseURL: API_BASE_URL || undefined,
  headers: { "Content-Type": "application/json" },
});

let refreshPromise: Promise<string | null> | null = null;

type RetryConfig = InternalAxiosRequestConfig & { _retry?: boolean };

const getAccessToken = (): string | null => localStorage.getItem(TOKEN_STORAGE_KEY);

const clearSession = () => {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
};

const refreshAccessToken = async (): Promise<string | null> => {
  if (!IS_API_CONFIGURED) return null;
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
  if (!refreshToken) return null;

  try {
    const response = await refreshClient.post<{ access_token: string; refresh_token: string }>(
      "/auth/refresh",
      { refresh_token: refreshToken },
    );
    localStorage.setItem(TOKEN_STORAGE_KEY, response.data.access_token);
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, response.data.refresh_token);
    return response.data.access_token;
  } catch {
    clearSession();
    return null;
  }
};

const getFreshAccessToken = async (): Promise<string | null> => {
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

const redirectToLogin = () => {
  if (typeof window !== "undefined" && window.location.pathname !== "/login") {
    window.location.assign("/login");
  }
};

const resolveRequestUrl = (path: string): string => {
  if (/^https?:\/\//i.test(path)) return path;
  if (!IS_API_CONFIGURED) {
    throw new ApiError(MISSING_CONFIG_MESSAGE, "config");
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
};

const buildStatusError = (status: number, detail?: string): ApiError => {
  if (status === 401) {
    return new ApiError(detail || "Your session has expired. Please sign in again.", "auth", status);
  }
  if (status === 403) {
    return new ApiError(detail || "You do not have permission to perform this action.", "forbidden", status);
  }
  if (status === 404) {
    return new ApiError(detail || "The requested resource or API endpoint was not found.", "not_found", status);
  }
  if (status >= 500) {
    return new ApiError(detail || `The backend server encountered an error (HTTP ${status}).`, "server", status);
  }
  return new ApiError(detail || `Request failed with HTTP ${status}.`, "unknown", status);
};

api.interceptors.request.use((config) => {
  const isAbsoluteUrl = /^https?:\/\//i.test(config.url ?? "");
  if (!IS_API_CONFIGURED && !isAbsoluteUrl) {
    return Promise.reject(new ApiError(MISSING_CONFIG_MESSAGE, "config"));
  }
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    if (error instanceof ApiError) {
      return Promise.reject(error);
    }

    const original = error.config as RetryConfig | undefined;
    const isAuthRequest = Boolean(original?.url?.includes("/auth/"));
    if (error.response?.status !== 401 || !original || original._retry || isAuthRequest) {
      return Promise.reject(error);
    }

    original._retry = true;
    const token = await getFreshAccessToken();
    if (!token) {
      redirectToLogin();
      return Promise.reject(error);
    }
    original.headers.Authorization = `Bearer ${token}`;
    return api(original);
  },
);

const executeFetchWithAuth = async (path: string, options: RequestInit = {}, retried = false): Promise<Response> => {
  const url = resolveRequestUrl(path);
  const headers = new Headers(options.headers || {});
  const token = getAccessToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch {
    throw new ApiError(NETWORK_OR_CORS_MESSAGE, "network");
  }

  const isAuthRequest = path.includes("/auth/");
  if (response.status === 401 && !retried && !isAuthRequest) {
    const freshToken = await getFreshAccessToken();
    if (freshToken) {
      const retryHeaders = new Headers(options.headers || {});
      retryHeaders.set("Authorization", `Bearer ${freshToken}`);
      return executeFetchWithAuth(path, { ...options, headers: retryHeaders }, true);
    }
    redirectToLogin();
  }

  return response;
};

const parseFetchError = async (response: Response): Promise<ApiError> => {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const errJson = (await response.json()) as { detail?: unknown; message?: unknown };
      const detail =
        typeof errJson.detail === "string"
          ? errJson.detail
          : typeof errJson.message === "string"
            ? errJson.message
            : undefined;
      return buildStatusError(response.status, detail);
    } catch {
      return new ApiError(
        `The backend returned an invalid JSON error response (HTTP ${response.status}).`,
        "invalid_json",
        response.status,
      );
    }
  }
  const errText = await response.text().catch(() => "");
  const trimmed = errText.trim().slice(0, 140);
  return buildStatusError(response.status, trimmed || undefined);
};

export async function apiFetchRaw(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await executeFetchWithAuth(path, options);
  if (!response.ok) {
    throw await parseFetchError(response);
  }
  return response;
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<any> {
  const response = await apiFetchRaw(path, options);
  const contentType = response.headers.get("content-type") || "";

  if (response.status === 204) {
    return null;
  }

  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      throw new ApiError(
        "The backend returned an invalid JSON response.",
        "invalid_json",
        response.status,
      );
    }
  }

  return response.text();
}

export {
  API_BASE_URL,
  IS_API_CONFIGURED,
  MISSING_CONFIG_MESSAGE,
  NETWORK_OR_CORS_MESSAGE,
  REFRESH_TOKEN_STORAGE_KEY,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
  clearSession,
};
export default api;
