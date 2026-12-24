import axios, { type AxiosError } from "axios";

import api, { ApiError, NETWORK_OR_CORS_MESSAGE } from "./api";
import type {
  AuthTokenResponse,
  ForgotPasswordPayload,
  ForgotPasswordResponse,
  LoginPayload,
  RegisterPayload,
  ResetPasswordPayload,
} from "../types";

export const loginUser = async (payload: LoginPayload): Promise<AuthTokenResponse> => {
  const response = await api.post<AuthTokenResponse>("/auth/login", payload);
  return response.data;
};

export const registerUser = async (payload: RegisterPayload) => {
  const response = await api.post("/auth/register", payload);
  return response.data;
};

export const logoutUser = async (refresh_token: string) => {
  await api.post("/auth/logout", { refresh_token });
};

export const forgotPassword = async (payload: ForgotPasswordPayload): Promise<ForgotPasswordResponse> => {
  const response = await api.post<ForgotPasswordResponse>("/auth/forgot-password", payload);
  return response.data;
};

export const resetPassword = async (payload: ResetPasswordPayload): Promise<ForgotPasswordResponse> => {
  const response = await api.post<ForgotPasswordResponse>("/auth/reset-password", payload);
  return response.data;
};

type ApiErrorDetail = string | Array<{ loc?: Array<string | number>; msg?: string }>;

export const getApiErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{ detail?: ApiErrorDetail }>;
    const detail = axiosError.response?.data?.detail;

    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail)) {
      const messages = detail
        .map(({ loc, msg }) => {
          const message = msg?.trim();
          if (!message) return null;
          const field = loc?.at(-1);
          return typeof field === "string" && field !== "body" ? `${field}: ${message}` : message;
        })
        .filter((message): message is string => Boolean(message));
      if (messages.length > 0) return messages.join(" ");
    }

    const status = axiosError.response?.status;
    if (status === 401) return "Your session has expired or your credentials are invalid.";
    if (status === 403) return "You do not have permission to perform this action.";
    if (status === 404) return "The requested resource or API endpoint was not found.";

    if (axiosError.request && !axiosError.response) {
      return NETWORK_OR_CORS_MESSAGE;
    }
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return fallback;
};
