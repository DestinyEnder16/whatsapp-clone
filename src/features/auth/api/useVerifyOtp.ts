// src/features/auth/api/useVerifyOtp.ts
import { captureSessionOwner } from "@/core/session/sessionOwner";
import { failureReason, trackEvent } from "@/services/analytics";
import { toApiError } from "@/services/api/apiError";
import { api } from "@/services/api/client";
import type { components } from "@/services/api/schema";
import { useMutation } from "@tanstack/react-query";

// Type extraction directly from schema
export type VerifyOtpInput = components["schemas"]["VerifyOtpDto"]; // { challengeId: string, code: string, device?: ... }
export type AuthResponse = components["schemas"]["AuthResponseDto"]; // { accessToken: string, refreshToken: string, user: ... }

export function useVerifyOtp() {
  return useMutation({
    mutationFn: async (payload: VerifyOtpInput): Promise<AuthResponse> => {
      const { data, error, response } = await api.POST("/v1/auth/otp/verify", {
        body: payload,
      });

      if (error) throw toApiError(error, response, "Verification failed");

      return data;
    },
    // A successful check is logged as `login`, once the session is stored.
    onMutate: () => captureSessionOwner(),
    onError: (error, _payload, owner) =>
      trackEvent("otp_verify_failed", { reason: failureReason(error) }, owner),
  });
}
