import { captureSessionOwner } from '@/core/session/sessionOwner';
import { failureReason, trackEvent } from '@/services/analytics';
import { toApiError } from '@/services/api/apiError';
import { api } from '@/services/api/client';
import type { components } from '@/services/api/schema';
import { useMutation } from '@tanstack/react-query';

export function useResendOtp() {
  return useMutation({
    mutationFn: async (payload: components['schemas']['ResendOtpDto']) => {
      const { data, error, response } = await api.POST('/v1/auth/otp/resend', {
        body: payload,
      });
      if (error) throw toApiError(error, response, 'Failed to resend OTP');
      return data;
    },
    onMutate: () => captureSessionOwner(),
    onSuccess: (_challenge, _payload, owner) =>
      trackEvent('otp_requested', { request: 'resend' }, owner),
    onError: (error, _payload, owner) =>
      trackEvent(
        'otp_request_failed',
        { request: 'resend', reason: failureReason(error) },
        owner
      ),
  });
}
