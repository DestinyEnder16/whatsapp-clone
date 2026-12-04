// src/features/auth/api/useRequestOtp.ts
import { captureSessionOwner } from '@/core/session/sessionOwner';
import { failureReason, trackEvent } from '@/services/analytics';
import { toApiError } from '@/services/api/apiError';
import { api } from '@/services/api/client';
import type { components } from '@/services/api/schema';
import { useMutation } from '@tanstack/react-query';

// You can extract the types directly from the schema
// IMPORTANT: Type Extraction
export type RequestOtpInput = components['schemas']['RequestOtpDto']; // { phoneNumber: string }
export type OtpChallenge = components['schemas']['OtpChallengeResponseDto']; // { challengeId: string, phoneNumberMasked: string, resendInSeconds: number }

export function useRequestOtp() {
  return useMutation({
    mutationFn: async (payload: RequestOtpInput): Promise<OtpChallenge> => {
      // api.POST autocompletes '/v1/auth/otp/request' and checks the body format!
      const { data, error, response } = await api.POST('/v1/auth/otp/request', {
        body: payload,
      });

      if (error) throw toApiError(error, response, 'Failed to send OTP');

      return data;
    },
    onMutate: () => captureSessionOwner(),
    onSuccess: (_challenge, _payload, owner) =>
      trackEvent('otp_requested', { request: 'first' }, owner),
    onError: (error, _payload, owner) =>
      trackEvent(
        'otp_request_failed',
        { request: 'first', reason: failureReason(error) },
        owner
      ),
  });
}
