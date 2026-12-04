// The event contract: every event the app may send, and its properties.
//
// Property values are closed sets of words, never free text. Message text,
// names, phone numbers, file names, conversation/message IDs and server error
// messages therefore cannot be passed to Analytics by accident: they do not
// type-check. docs/analytics.md says when each event is sent.
import type { FailureReason } from './failureReason';

type NoProperties = Record<string, never>;

export type MessageType = 'text' | 'image';
export type SendAttempt = 'first' | 'retry';
export type ConfirmedBy = 'http' | 'socket' | 'history';
/**
 * none              - confirmed by its first attempt
 * retry             - confirmed after the user retried it
 * late_confirmation - it had failed, or the app had restarted, and the server
 *                     turned out to have it without any retry
 */
export type Recovery = 'none' | 'retry' | 'late_confirmation';
export type UploadPurpose = 'message_attachment' | 'profile_avatar';
export type UploadProgress =
  | 'authorized'
  | 'transferred'
  | 'completed'
  | 'assigned';

export interface AnalyticsEvents {
  // Authentication and onboarding
  onboarding_started: NoProperties;
  otp_requested: { request: 'first' | 'resend' };
  otp_request_failed: { request: 'first' | 'resend'; reason: FailureReason };
  otp_verify_failed: { reason: FailureReason };
  login: { method: 'phone_otp'; profile: 'complete' | 'incomplete' };
  sign_up: { method: 'phone_otp' };
  onboarding_completed: { photo: 'uploaded' | 'skipped' };
  logout: NoProperties;

  // Conversations
  conversation_opened: { conversation_type: 'direct' | 'group' };
  conversation_open_failed: { reason: FailureReason };

  // Messages
  message_send_attempted: { message_type: MessageType; attempt: SendAttempt };
  message_send_failed: {
    message_type: MessageType;
    attempt: SendAttempt;
    failed_stage: 'upload' | 'send';
    reason: FailureReason;
  };
  message_send_confirmed: {
    message_type: MessageType;
    confirmed_by: ConfirmedBy;
    recovery: Recovery;
  };

  // Staged media
  media_upload_started: { purpose: UploadPurpose; upload: 'new' | 'resumed' };
  media_upload_stage: { purpose: UploadPurpose; stage: UploadProgress };
  media_upload_failed: {
    purpose: UploadPurpose;
    failed_stage: 'selected' | UploadProgress;
    reason: FailureReason;
  };
}

export type AnalyticsEventName = keyof AnalyticsEvents;
